import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as BackgroundPolicy from "../../background/BackgroundPolicy.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderEventLoggers from "@t3tools/provider-core/server/ProviderEventLoggers";
import * as AntigravityInstallation from "../AntigravityInstallation.ts";
import * as ModelManifest from "../ModelManifest.ts";
import { resolveProviderCompatibility } from "../providerCompatibility.ts";
import * as ProviderHostLive from "../ProviderHostLive.ts";
import { AntigravityDriver } from "./AntigravityDriver.ts";

const windowsHost = HostProcess.Platform.defaultValue() === "win32";
const decodeRequest = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      method: Schema.optional(Schema.String),
      params: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
);

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

const layerTest = ProviderHostLive.layer.pipe(
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(
    ServerConfig.layerTest(process.cwd(), {
      prefix: "t3-antigravity-driver-catalog-probe-",
    }).pipe(
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      Layer.provideMerge(ServerSettings.layerTest()),
      Layer.provideMerge(
        Layer.mock(BackgroundPolicy.BackgroundPolicy)({
          shouldRunScopeWork: () => Effect.succeed(false),
        }),
      ),
      Layer.provideMerge(
        Layer.succeed(
          ProviderEventLoggers.ProviderEventLoggers,
          ProviderEventLoggers.NoOpProviderEventLoggers,
        ),
      ),
      Layer.provideMerge(ModelManifest.layerTest),
      Layer.provideMerge(IdAllocator.layer),
      Layer.provideMerge(McpProviderSessions.layer),
    ),
  ),
);

it.layer(layerTest)("AntigravityDriver catalog probing", (it) => {
  it.effect.skipIf(windowsHost)(
    "probes other models even when the initial default model reports no thought_level",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const nodePath = yield* HostProcess.ExecutablePath;
        const baseEnv = yield* HostProcess.Environment;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ag-probe-" });
        const instanceId = ProviderInstanceId.make(path.basename(root));
        const mockAgentPath = yield* path.fromFileUrl(
          new URL("../../../scripts/acp-mock-agent.ts", import.meta.url),
        );
        const requestLog = path.join(root, "requests.jsonl");
        const executablePath = path.join(root, "agy");
        yield* fs.writeFileString(
          executablePath,
          [
            "#!/bin/sh",
            "export T3_ACP_AGENT_VERSION='1.5.12'",
            `exec ${shellQuote(nodePath)} ${shellQuote(mockAgentPath)} "$@"`,
            "",
          ].join("\n"),
        );
        yield* fs.chmod(executablePath, 0o755);

        const executable = {
          executablePath,
          source: "managed",
          version: "1.5.12",
          managedVersionDirectory: root,
        } satisfies AntigravityInstallation.AntigravityExecutable;
        const layerInstallation = Layer.mock(AntigravityInstallation.AntigravityInstallation)({
          managedDirectory: root,
          compatibility: (version) =>
            Effect.succeed(
              resolveProviderCompatibility(
                ModelManifest.BUNDLED_MODEL_MANIFEST.compatibility,
                ProviderDriverKind.make("antigravity"),
                version,
              ),
            ),
          resolve: () => Effect.succeed(executable),
          acquire: () => Effect.succeed(executable),
        });

        const instance = yield* AntigravityDriver.create({
          instanceId,
          displayName: "Google probe account",
          enabled: true,
          config: AntigravityDriver.defaultConfig(),
          environment: [
            { name: "PATH", value: baseEnv.PATH ?? "", sensitive: false },
            { name: "T3_ACP_ANTIGRAVITY", value: "1", sensitive: false },
            {
              name: "T3_ACP_ANTIGRAVITY_THOUGHT_LEVEL",
              value: "secondary-only",
              sensitive: false,
            },
            { name: "T3_ACP_REQUEST_LOG_PATH", value: requestLog, sensitive: false },
          ],
        }).pipe(Effect.provide(layerInstallation));

        if (!instance.refreshModels) {
          return yield* Effect.die("Antigravity does not expose model refresh.");
        }
        yield* instance.refreshModels();

        const snapshot: ServerProvider = yield* instance.snapshot.getSnapshot;
        const defaultModel = snapshot.models.find((model) => model.slug === "gemini-test-low");
        const secondaryModel = snapshot.models.find((model) => model.slug === "gemini-test-high");
        expect(defaultModel?.isDefault).toBe(true);
        expect(defaultModel?.capabilities?.optionDescriptors).toEqual([]);
        expect(secondaryModel?.capabilities?.optionDescriptors).toEqual([
          {
            id: "thought_level",
            label: "Thinking Level",
            type: "select",
            currentValue: "medium",
            role: "reasoning",
            options: [
              { id: "low", label: "Low" },
              { id: "medium", label: "Medium" },
              { id: "high", label: "High" },
            ],
          },
        ]);

        const requests = yield* Effect.forEach(
          (yield* fs.readFileString(requestLog)).split(/\r?\n/u).filter(Boolean),
          (line) => decodeRequest(line),
        );
        expect(
          requests
            .filter(
              (request) =>
                request.method === "session/set_config_option" &&
                request.params?.configId === "model",
            )
            .map((request) => request.params?.value),
        ).toEqual(["gemini-test-high", "gemini-test-low"]);
      }),
  );
});
