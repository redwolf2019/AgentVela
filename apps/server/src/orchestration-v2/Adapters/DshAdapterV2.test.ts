import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  type RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";
import { ACP_PROTOCOL } from "@t3tools/provider-acp/server/adapter";
import { DshSettings } from "@t3tools/provider-dsh/settings";
import { DSH_DRIVER_KIND, makeDshAdapterV2 } from "@t3tools/provider-dsh/testing";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import { ProviderAdapterV2RuntimePolicy } from "@t3tools/provider-core/server/ProviderAdapter";
import * as TestProviderHost from "@t3tools/provider-testing/TestProviderHost";
import { resolveSelfInvocation } from "@t3tools/shared/nodeRuntime";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { knownDriverLabels } from "../../policy/managedProviders.ts";
import { mapSettingsSecrets, SECRET_REDACTED } from "../../settingsSecrets.ts";
import {
  decodeAcpReplayTranscript,
  makeAcpReplayCompletenessAssertion,
  makeAcpReplayRuntime,
} from "./AcpAdapterV2.testkit.ts";

const testLayer = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  IdAllocator.layer,
  McpProviderSessions.layer,
  TestProviderHost.layer().pipe(
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  ),
);

const SESSION_ID = "dsh-session-01";
const ENABLED_DSH_SETTINGS = Schema.decodeSync(DshSettings)({ enabled: true });
const DEFAULT_TUPLE = JSON.stringify(["synthetic-provider", "model-alpha"]);
const ALT_TUPLE = JSON.stringify(["alt-gateway", "model-gamma"]);

type Frame = Record<string, unknown>;
const outbound = (method: string, params: unknown = "<any>"): Frame => ({
  type: "expect_outbound",
  label: method,
  frame: { kind: "request", method, params },
});
const answer = (method: string, result: unknown): Frame => ({
  type: "emit_inbound",
  label: `${method}.result`,
  frame: { kind: "response", method, result },
});
const notify = (update: Record<string, unknown>): Frame => ({
  type: "emit_inbound",
  label: `session/update:${String(update.sessionUpdate)}`,
  frame: {
    kind: "notification",
    method: "session/update",
    params: { sessionId: SESSION_ID, update },
  },
});

const dshConfigOptions = (currentModel: string, currentEffort: string) => [
  {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: currentModel,
    options: [
      {
        group: "synthetic-provider",
        name: "Synthetic Provider",
        options: [{ value: DEFAULT_TUPLE, name: "Model Alpha" }],
      },
      {
        group: "alt-gateway",
        name: "Alt Gateway",
        options: [{ value: ALT_TUPLE, name: "Model Gamma" }],
      },
    ],
  },
  {
    id: "reasoning_effort",
    name: "Reasoning effort",
    category: "thought_level",
    type: "select",
    currentValue: currentEffort,
    options: [
      { value: "", name: "Provider default" },
      { value: "low", name: "Low" },
      { value: "high", name: "High" },
    ],
  },
];

const initializeFrames: ReadonlyArray<Frame> = [
  outbound("initialize"),
  answer("initialize", {
    protocolVersion: 1,
    agentCapabilities: {
      mcpCapabilities: { http: true },
      promptCapabilities: { image: true, audio: false, embeddedContext: false },
      sessionCapabilities: { close: {}, list: {}, resume: {} },
    },
    agentInfo: { name: "deepseek-harness-acp", version: "0.0.1" },
    authMethods: [],
  }),
];

const runDshAdapterScenario = Effect.fn("runDshAdapterScenario")(function* (input: {
  readonly scenario: string;
  readonly frames: ReadonlyArray<Frame>;
  readonly openRuntimeMode: RuntimeMode;
  readonly turnRuntimeMode?: RuntimeMode;
  readonly openModel?: string;
  readonly turnModel?: string;
  readonly turnEffort?: string;
}) {
  const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const replayDir = yield* fileSystem.makeTempDirectoryScoped({
    prefix: `t3-dsh-${input.scenario}-`,
  });
  const statusPath = path.join(replayDir, "status.json");
  const transcript = yield* decodeAcpReplayTranscript(
    {
      provider: DSH_DRIVER_KIND,
      protocol: ACP_PROTOCOL,
      version: "1",
      scenario: input.scenario,
      entries: input.frames as never,
    },
    DSH_DRIVER_KIND,
  );
  const instanceId = ProviderInstanceId.make(`dsh-${input.scenario}`);
  const adapter = yield* makeDshAdapterV2({
    instanceId,
    settings: ENABLED_DSH_SETTINGS,
    environment: {},
    selfInvocation: yield* resolveSelfInvocation(),
    makeRuntime: makeAcpReplayRuntime({
      transcript,
      statusPath,
      scriptPath: yield* path.fromFileUrl(
        new URL("../../../scripts/acp-replay-agent.ts", import.meta.url),
      ),
      childProcessSpawner,
      fileSystem,
    }),
  });
  const threadId = ThreadId.make(`thread-dsh-${input.scenario}`);
  const openSelection = { instanceId, model: input.openModel ?? "default" };
  const openPolicy = ProviderAdapterV2RuntimePolicy.make({
    runtimeMode: input.openRuntimeMode,
    interactionMode: "default",
    cwd: replayDir,
  });

  const turnOutcome = yield* Effect.gen(function* () {
    const session = yield* adapter.openSession({
      threadId,
      providerSessionId: ProviderSessionId.make(`provider-session-dsh-${input.scenario}`),
      modelSelection: openSelection,
      runtimePolicy: openPolicy,
    });
    const providerThread = yield* session.ensureThread({
      threadId,
      modelSelection: openSelection,
      runtimePolicy: openPolicy,
    });
    const now = yield* DateTime.now;
    const turnPolicy = ProviderAdapterV2RuntimePolicy.make({
      runtimeMode: input.turnRuntimeMode ?? input.openRuntimeMode,
      interactionMode: "default",
      cwd: replayDir,
    });
    const turnSelection = {
      instanceId,
      model: input.turnModel ?? openSelection.model,
      ...(input.turnEffort === undefined
        ? {}
        : { options: [{ id: "reasoning_effort", value: input.turnEffort }] }),
    };
    const turnExit = yield* Effect.exit(
      session.startTurn({
        appThread: {
          createdBy: "user",
          creationSource: "web",
          id: threadId,
          projectId: ProjectId.make(`project:${threadId}`),
          title: "dsh adapter test",
          providerInstanceId: instanceId,
          modelSelection: turnSelection,
          runtimeMode: turnPolicy.runtimeMode,
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          activeProviderThreadId: providerThread.id,
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
          forkedFrom: null,
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        },
        threadId,
        runId: RunId.make(`run:${threadId}:1`),
        runOrdinal: 1,
        providerTurnOrdinal: 1,
        attemptId: RunAttemptId.make(`attempt:${threadId}:1`),
        rootNodeId: NodeId.make(`node:${threadId}:1`),
        providerThread,
        modelSelection: turnSelection,
        runtimePolicy: turnPolicy,
        message: {
          createdBy: "user",
          creationSource: "web",
          messageId: MessageId.make(`msg:${threadId}:1`),
          text: "hello dsh",
          attachments: [],
        },
      }),
    );
    if (Exit.isFailure(turnExit)) {
      return { exit: turnExit, events: [] as ReadonlyArray<unknown> };
    }
    const events = yield* session.events.pipe(
      Stream.takeUntil((event) => event.type === "turn.terminal"),
      Stream.runCollect,
    );
    return { exit: turnExit, events: Array.from(events) };
  }).pipe(Effect.scoped);

  yield* makeAcpReplayCompletenessAssertion(fileSystem, statusPath, transcript);
  return turnOutcome;
});

describe("DshAdapterV2", () => {
  it.layer(testLayer)("ACP session lifecycle", (it) => {
    it.effect(
      "switches provider/model tuple and reasoning_effort and settles turn with usage",
      () =>
        Effect.gen(function* () {
          const result = yield* runDshAdapterScenario({
            scenario: "switch-model-and-usage",
            openRuntimeMode: "approval-required",
            openModel: "default",
            turnModel: "alt-gateway/model-gamma",
            turnEffort: "high",
            frames: [
              ...initializeFrames,
              outbound("session/new"),
              answer("session/new", {
                sessionId: SESSION_ID,
                configOptions: dshConfigOptions(DEFAULT_TUPLE, ""),
              }),
              outbound("session/set_config_option", {
                sessionId: SESSION_ID,
                configId: "model",
                value: ALT_TUPLE,
              }),
              answer("session/set_config_option", {
                configOptions: dshConfigOptions(ALT_TUPLE, ""),
              }),
              outbound("session/set_config_option", {
                sessionId: SESSION_ID,
                configId: "reasoning_effort",
                value: "high",
              }),
              answer("session/set_config_option", {
                configOptions: dshConfigOptions(ALT_TUPLE, "high"),
              }),
              outbound("session/prompt"),
              notify({
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: "Hello from DeepSeek Harness" },
              }),
              notify({
                sessionUpdate: "usage_update",
                used: 4096,
                size: 131072,
              }),
              answer("session/prompt", { stopReason: "end_turn" }),
              outbound("session/close", { sessionId: SESSION_ID }),
              answer("session/close", {}),
            ],
          });
          assert.isTrue(Exit.isSuccess(result.exit));
          assert.isTrue(
            result.events.some(
              (event) =>
                typeof event === "object" &&
                event !== null &&
                "type" in event &&
                event.type === "turn.terminal",
            ),
          );
        }).pipe(Effect.scoped),
    );

    it.effect("fails closed when runtimeMode changes mid-session", () =>
      Effect.gen(function* () {
        const result = yield* runDshAdapterScenario({
          scenario: "permission-mode-change-fails-closed",
          openRuntimeMode: "full-access",
          turnRuntimeMode: "approval-required",
          openModel: "default",
          frames: [
            ...initializeFrames,
            outbound("session/new"),
            answer("session/new", {
              sessionId: SESSION_ID,
              configOptions: dshConfigOptions(DEFAULT_TUPLE, ""),
            }),
            outbound("session/close", { sessionId: SESSION_ID }),
            answer("session/close", {}),
          ],
        });
        if (Exit.isSuccess(result.exit)) {
          assert.fail("Expected mid-session permission downgrade to fail closed");
        }
        assert.include(Cause.pretty(result.exit.cause), "locks its permission mode");
      }).pipe(Effect.scoped),
    );
  });

  it("registers dsh secret redaction and managed provider metadata", () => {
    const driver = ProviderDriverKind.make("dsh");
    const dshInstanceId = ProviderInstanceId.make("dsh");
    assert.isTrue(
      knownDriverLabels().some(
        (entry) => entry.driver === driver && entry.label === "DeepSeek Harness",
      ),
    );
    const seenSecrets: Array<{ readonly name: string; readonly value: string }> = [];
    const redacted = mapSettingsSecrets(
      {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: {
          ...DEFAULT_SERVER_SETTINGS.providerInstances,
          [dshInstanceId]: {
            driver,
            enabled: true,
            environment: [],
            config: { apiKey: "sk-live-secret", homePath: "~/.dsh" },
          },
        },
      },
      (secret) => {
        seenSecrets.push({ name: secret.secretName, value: secret.value });
        return { value: SECRET_REDACTED, redacted: true };
      },
    );
    assert.isTrue(seenSecrets.some((entry) => entry.value === "sk-live-secret"));
    const dshConfig = redacted.providerInstances[dshInstanceId]?.config as
      | Record<string, unknown>
      | undefined;
    assert.equal(dshConfig?.apiKey, SECRET_REDACTED);
  });
});
