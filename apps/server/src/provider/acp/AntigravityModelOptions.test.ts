import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { AntigravitySettings, ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as EffectAcpSchema from "effect-acp/compat";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as BackgroundPolicy from "../../background/BackgroundPolicy.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { makeAntigravityProvider } from "../AntigravityProvider.ts";
import * as ProviderHostLive from "../ProviderHostLive.ts";
import {
  antigravityModelCapabilities,
  antigravityModelConfigOptions,
  antigravityProbeModelSequence,
  mergeLiveAntigravityModelConfigOptions,
} from "./AntigravityModelOptions.ts";

const decodeSettings = Schema.decodeSync(AntigravitySettings);
const instanceId = ProviderInstanceId.make("antigravity-options-test");
const driver = ProviderDriverKind.make("antigravity");

const modelSelect = (
  currentValue: string,
  options: EffectAcpSchema.SessionConfigSelectOptions = [
    { value: "orchestrator", name: "Orchestrator" },
    { value: "neon", name: "Neon" },
  ],
): EffectAcpSchema.SessionConfigOption => ({
  id: "model",
  name: "Model",
  category: "model",
  type: "select",
  currentValue,
  options,
});

const thoughtLevelOption = (
  currentValue: string,
  levels: ReadonlyArray<string> = ["low", "medium", "high", "xhigh"],
): EffectAcpSchema.SessionConfigOption => ({
  id: "thought_level",
  name: "Thinking Level",
  category: "thought_level",
  type: "select",
  currentValue,
  options: levels.map((value) => ({ value, name: value })),
});

const plannerOption = (currentValue: string): EffectAcpSchema.SessionConfigOption => ({
  id: "planner_model",
  name: "Planner",
  category: "model_config",
  type: "select",
  currentValue,
  options: [
    { value: "neon", name: "Neon" },
    { value: "carbon", name: "Carbon" },
  ],
});

const verboseThinkingOption = (currentValue: boolean): EffectAcpSchema.SessionConfigOption => ({
  id: "thinking",
  name: "Thinking",
  category: "model_config",
  type: "boolean",
  currentValue,
});

const layerTest = ProviderHostLive.layer.pipe(
  Layer.provideMerge(
    Layer.mock(BackgroundPolicy.BackgroundPolicy)({
      shouldRunScopeWork: () => Effect.succeed(false),
    }),
  ),
  Layer.provideMerge(ServerSettings.layerTest()),
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provide(
    ServerConfig.layerTest(process.cwd(), { prefix: "t3-antigravity-model-options-" }).pipe(
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    ),
  ),
);

describe("AntigravityModelOptions", () => {
  it("filters out model, mode, and collaboration_mode while keeping all model options", () => {
    const modeByCategory: EffectAcpSchema.SessionConfigOption = {
      id: "session_mode",
      name: "Mode",
      category: "mode",
      type: "select",
      currentValue: "default",
      options: [{ value: "default", name: "Default" }],
    };
    const modeById: EffectAcpSchema.SessionConfigOption = {
      id: "mode",
      name: "Mode",
      type: "select",
      currentValue: "default",
      options: [{ value: "default", name: "Default" }],
    };
    const collaborationMode: EffectAcpSchema.SessionConfigOption = {
      id: "collab",
      name: "Collaboration",
      category: "collaboration_mode",
      type: "select",
      currentValue: "default",
      options: [{ value: "default", name: "Default" }],
    };
    const thinking = thoughtLevelOption("high");
    const planner = plannerOption("neon");
    const verbose = verboseThinkingOption(true);

    expect(antigravityModelConfigOptions(undefined)).toEqual([]);
    expect(antigravityModelConfigOptions(null)).toEqual([]);
    expect(
      antigravityModelConfigOptions([
        modelSelect("orchestrator"),
        modeByCategory,
        modeById,
        collaborationMode,
        thinking,
        planner,
        verbose,
      ]),
    ).toEqual([thinking, planner, verbose]);
  });

  it("maps multiple selects and booleans into model capabilities", () => {
    expect(antigravityModelCapabilities(undefined)).toEqual({ optionDescriptors: [] });
    expect(antigravityModelCapabilities([])).toEqual({ optionDescriptors: [] });

    const capabilities = antigravityModelCapabilities([
      thoughtLevelOption("high"),
      plannerOption("carbon"),
      verboseThinkingOption(false),
    ]);
    expect(capabilities.optionDescriptors).toEqual([
      {
        id: "thought_level",
        label: "Thinking Level",
        type: "select",
        currentValue: "high",
        role: "reasoning",
        options: [
          { id: "low", label: "low" },
          { id: "medium", label: "medium" },
          { id: "high", label: "high" },
          { id: "xhigh", label: "xhigh" },
        ],
      },
      {
        id: "planner_model",
        label: "Planner",
        type: "select",
        currentValue: "carbon",
        options: [
          { id: "neon", label: "Neon" },
          { id: "carbon", label: "Carbon" },
        ],
      },
      {
        id: "thinking",
        label: "Thinking",
        type: "boolean",
        currentValue: false,
      },
    ]);
  });

  it("merges live option updates, learning unobserved selects without overwriting defaults", () => {
    const initial = [
      thoughtLevelOption("high"),
      plannerOption("neon"),
      verboseThinkingOption(true),
    ];
    const withoutDefault = <T extends { readonly currentValue: unknown }>(option: T) => {
      const { currentValue: _selected, ...rest } = option;
      return rest;
    };
    const learnedInitial = [
      withoutDefault(thoughtLevelOption("high")),
      withoutDefault(plannerOption("neon")),
      verboseThinkingOption(true),
    ];
    expect(mergeLiveAntigravityModelConfigOptions(undefined, initial)).toEqual(learnedInitial);
    expect(mergeLiveAntigravityModelConfigOptions(initial, [])).toEqual([]);
    expect(mergeLiveAntigravityModelConfigOptions([], initial)).toEqual(learnedInitial);

    const addedOption: EffectAcpSchema.SessionConfigOption = {
      id: "executor_effort",
      name: "Executor Effort",
      category: "model_config",
      type: "select",
      currentValue: "medium",
      options: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
      ],
    };
    const merged = mergeLiveAntigravityModelConfigOptions(initial, [
      thoughtLevelOption("xhigh", ["low", "medium", "high", "xhigh", "max"]),
      plannerOption("carbon"),
      verboseThinkingOption(false),
      addedOption,
    ]);
    expect(merged).toEqual([
      thoughtLevelOption("high", ["low", "medium", "high", "xhigh", "max"]),
      plannerOption("neon"),
      verboseThinkingOption(true),
      withoutDefault(addedOption),
    ]);

    const narrowed = mergeLiveAntigravityModelConfigOptions(initial, [
      thoughtLevelOption("medium", ["low", "medium"]),
    ]);
    expect(narrowed).toEqual([thoughtLevelOption("medium", ["low", "medium"])]);
  });

  it("computes probe sequences for any multi-model session including custom model ids", () => {
    expect(antigravityProbeModelSequence(undefined)).toEqual([]);
    expect(
      antigravityProbeModelSequence([modelSelect("only", [{ value: "only", name: "Only" }])]),
    ).toEqual([]);
    expect(
      antigravityProbeModelSequence([
        {
          id: "active_model",
          name: "Model",
          category: "model",
          type: "select",
          currentValue: "orchestrator",
          options: [
            {
              groupId: "g1",
              name: "Group 1",
              options: [
                { value: "orchestrator", name: "Orchestrator" },
                { value: "neon", name: "Neon" },
              ],
            },
            {
              groupId: "g2",
              name: "Group 2",
              options: [
                { value: "neon", name: "Neon" },
                { value: "carbon", name: "Carbon" },
              ],
            },
          ],
        },
      ]),
    ).toEqual(["neon", "carbon", "orchestrator"]);
  });
});

it.layer(layerTest)("AntigravityProvider multi-option retention", (it) => {
  it.effect(
    "retains multiple non-mode options per model and protects catalog defaults from live sessions",
    () =>
      Effect.gen(function* () {
        const initialProbe = yield* Deferred.make<EffectAcpSchema.InitializeResponse>();
        const provider = yield* makeAntigravityProvider(decodeSettings({ enabled: true }), {
          stampIdentity: (snapshot) => Effect.succeed({ ...snapshot, instanceId, driver }),
          probe: Deferred.await(initialProbe),
          supportsTextGeneration: Effect.succeed(true),
        });
        const ready = yield* Stream.toPull(
          provider.snapshot.streamChanges.pipe(Stream.filter((snapshot) => snapshot.installed)),
        );
        yield* Deferred.succeed(initialProbe, {
          protocolVersion: 1,
          agentInfo: { name: "antigravity-acp", title: "Google Antigravity", version: "1.5.19" },
        });
        yield* ready;

        const modelsOption = modelSelect("orchestrator");
        const modeOption: EffectAcpSchema.SessionConfigOption = {
          id: "mode",
          name: "Mode",
          category: "mode",
          type: "select",
          currentValue: "default",
          options: [{ value: "default", name: "Default" }],
        };
        yield* provider.onSessionStarted(
          {
            sessionId: "session-1",
            initializeResult: { protocolVersion: 1 },
            sessionSetupResult: {
              sessionId: "session-1",
              configOptions: [
                modelsOption,
                modeOption,
                thoughtLevelOption("high"),
                plannerOption("neon"),
                verboseThinkingOption(true),
              ],
            },
            modelConfigId: "model",
          },
          "/workspace",
        );

        yield* provider.onConfigOptionsUpdated([
          modelsOption,
          modeOption,
          thoughtLevelOption("xhigh"),
          plannerOption("carbon"),
          verboseThinkingOption(false),
        ]);

        const snapshot = yield* provider.snapshot.getSnapshot;
        const descriptors = snapshot.models.find((model) => model.slug === "orchestrator")
          ?.capabilities?.optionDescriptors;
        expect(descriptors).toMatchObject([
          { id: "thought_level", currentValue: "high", role: "reasoning" },
          { id: "planner_model", currentValue: "neon" },
          { id: "thinking", currentValue: true },
        ]);
        expect(descriptors?.some((descriptor) => descriptor.id === "mode")).toBe(false);
      }),
  );
});
