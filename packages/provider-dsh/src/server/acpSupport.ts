import {
  type ModelSelection,
  ProviderDriverKind,
  type ProviderOptionDescriptor,
  type RuntimeMode,
  type ServerProviderModel,
  type ServerProviderSubProvider,
  settingsSecretLiteral,
} from "@t3tools/contracts";
import { tokenizeCliArgs } from "@t3tools/shared/cliArgs";
import { createModelCapabilities } from "@t3tools/shared/model";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as EffectAcpErrors from "effect-acp/errors";
import type * as EffectAcpSchema from "effect-acp/compat";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as AcpSessionRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import {
  acpPermissionDisposition,
  type AcpPermissionDisposition,
} from "@t3tools/provider-acp/server/clientPolicy";
import {
  collectSessionConfigOptionValues,
  findModelConfigOption,
} from "@t3tools/provider-acp/server/runtimeModel";
import {
  ACP_EMPTY_OPTION_VALUE,
  acpProviderOptionDescriptors,
} from "@t3tools/provider-acp/server/sessionConfig";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import type { DshSettings } from "../settings.ts";

export const DSH_DRIVER_KIND = ProviderDriverKind.make("dsh");
export const DSH_DEFAULT_MODEL_SLUG = "default";
export const DSH_MIN_NODE_VERSION = "24.9.0";
const DSH_MODEL_CONFIG_ID = "model";
const DSH_REASONING_CONFIG_ID = "reasoning_effort";
export const DSH_ACP_CANCEL_BEHAVIOR = "wait-for-prompt" as const;

export const DSH_SUPPORTED_RUNTIME_MODES = [
  "approval-required",
  "full-access",
] as const satisfies ReadonlyArray<RuntimeMode>;

export type DshPermissionMode = "workspace-write" | "danger-full-access";

const AMBIENT_DSH_ENV_KEYS = new Set([
  "DEEPSEEK_API_KEY",
  "DEEPSEEK_BASE_URL",
  "DSH_HOME",
  "DSH_PERMISSION_MODE",
]);

const DSH_DEFAULT_EFFORT_OPTION_DESCRIPTOR: ProviderOptionDescriptor = {
  id: DSH_REASONING_CONFIG_ID,
  label: "Reasoning effort",
  type: "select",
  role: "reasoning",
  options: [
    { id: ACP_EMPTY_OPTION_VALUE, label: "Provider default", isDefault: true },
    { id: "off", label: "Off" },
    { id: "low", label: "Low" },
    { id: "high", label: "High" },
    { id: "max", label: "Max" },
  ],
};

export const DSH_BASELINE_MODEL_CAPABILITIES = createModelCapabilities({
  optionDescriptors: [DSH_DEFAULT_EFFORT_OPTION_DESCRIPTOR],
});

const decodeModelTuple = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])),
);
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export function stripAmbientDshEnvironment(hostEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const cleaned: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(hostEnv)) {
    if (AMBIENT_DSH_ENV_KEYS.has(key.toUpperCase())) continue;
    cleaned[key] = value;
  }
  return cleaned;
}

export function resolveDshHomePath(input: {
  readonly instanceId: string;
  readonly configuredHomePath: string;
  readonly environmentHomePath?: string | undefined;
  readonly stateDir: string;
  readonly userHomeDir: string;
  readonly path: Path.Path;
}): string {
  const explicit = input.configuredHomePath.trim();
  if (explicit.length > 0) {
    return input.path.resolve(expandHomePath(explicit, input.userHomeDir));
  }
  const envHome = input.environmentHomePath?.trim();
  if (envHome && envHome.length > 0) {
    return input.path.resolve(expandHomePath(envHome, input.userHomeDir));
  }
  return input.path.join(input.stateDir, "providers", "dsh", input.instanceId);
}

export function buildDshProcessEnvironment(input: {
  readonly settings: Pick<DshSettings, "apiKey" | "baseUrl">;
  readonly mergedEnvironment: NodeJS.ProcessEnv;
  readonly dshHome: string;
  readonly permissionMode?: DshPermissionMode;
}): NodeJS.ProcessEnv {
  const apiKey = settingsSecretLiteral(input.settings.apiKey).trim();
  const baseUrl = input.settings.baseUrl.trim();
  return {
    ...input.mergedEnvironment,
    DSH_HOME: input.dshHome,
    ...(apiKey.length > 0 ? { DEEPSEEK_API_KEY: apiKey } : {}),
    ...(baseUrl.length > 0 ? { DEEPSEEK_BASE_URL: baseUrl } : {}),
    ...(input.permissionMode !== undefined ? { DSH_PERMISSION_MODE: input.permissionMode } : {}),
  };
}

export function dshLaunchPermissionMode(
  policy: ProviderAdapter.ProviderAdapterV2RuntimePolicy,
): DshPermissionMode {
  return policy.runtimeMode === "full-access" &&
    policy.approvalPolicy === undefined &&
    policy.sandboxPolicy === undefined
    ? "danger-full-access"
    : "workspace-write";
}

export function dshPermissionDisposition(
  policy: ProviderAdapter.ProviderAdapterV2RuntimePolicy,
  request: EffectAcpSchema.RequestPermissionRequest,
): AcpPermissionDisposition {
  if (dshLaunchPermissionMode(policy) === "workspace-write") {
    return acpPermissionDisposition({ ...policy, runtimeMode: "approval-required" }, request);
  }
  return acpPermissionDisposition(policy, request);
}

/**
 * dsh persists its initial permission preset into the session log and cannot
 * switch sandboxes over ACP; reject mid-session mode changes fail-closed.
 */
export function withDshLaunchModeGuard(
  runtime: AcpSessionRuntime.AcpSessionRuntime["Service"],
  launchedMode: DshPermissionMode,
): AcpSessionRuntime.AcpSessionRuntime["Service"] {
  return {
    ...runtime,
    setMode: (requested) =>
      requested === launchedMode
        ? Effect.succeed({})
        : Effect.fail(
            new EffectAcpErrors.AcpRequestError({
              code: -32602,
              method: "session/set_mode",
              errorMessage:
                "DeepSeek Harness locks its permission mode when a session starts. Start a new thread to switch permission modes.",
            }),
          ),
  };
}

export function buildDshAcpArgs(launchArgs: string): ReadonlyArray<string> {
  const tokens = tokenizeCliArgs(launchArgs);
  const separatorIndex = tokens.indexOf("--");
  const launcherTokens = separatorIndex === -1 ? tokens : tokens.slice(0, separatorIndex);
  const hasExplicitProfile =
    launcherTokens.some((token) => token === "--profile" || token.startsWith("--profile=")) ||
    (launcherTokens[0] !== undefined && !launcherTokens[0].startsWith("-"));
  return hasExplicitProfile ? tokens : ["--profile", "acp", ...tokens];
}

export const withDshIsolatedProbePatch = Effect.fn("DshAcpSupport.withIsolatedProbePatch")(
  function* (args: ReadonlyArray<string>) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-dsh-probe-" });
    const patchPath = path.join(directory, "probe.json");
    const patch = yield* encodeJson([
      { id: "session-persistence-jsonl", config: { root: path.join(directory, "sessions") } },
      { id: "session-projection-cache", disabled: true },
    ]);
    yield* fs.writeFileString(patchPath, patch);
    const separatorIndex = args.indexOf("--");
    const patchedArgs =
      separatorIndex === -1
        ? [...args, "--patch", patchPath]
        : [...args.slice(0, separatorIndex), "--patch", patchPath, ...args.slice(separatorIndex)];
    return { args: patchedArgs, cwd: directory };
  },
);

function formatDshModelSlug(provider: string, model: string): string {
  return `${provider}/${model}`;
}

export function parseDshAcpModelValue(
  raw: string,
): { readonly provider: string; readonly model: string; readonly slug: string } | undefined {
  const decoded = decodeModelTuple(raw);
  if (Option.isNone(decoded)) return undefined;
  const [provider, model] = decoded.value;
  if (provider.length === 0 || model.length === 0) return undefined;
  return { provider, model, slug: formatDshModelSlug(provider, model) };
}

export function toDshAcpModelValue(slug: string, advertisedValues: ReadonlyArray<string>): string {
  const trimmed = slug.trim();
  if (advertisedValues.includes(trimmed)) return trimmed;
  const exactSlugMatch = advertisedValues.find(
    (raw) => parseDshAcpModelValue(raw)?.slug === trimmed,
  );
  if (exactSlugMatch !== undefined) return exactSlugMatch;
  const slashIndex = trimmed.indexOf("/");
  if (slashIndex > 0 && slashIndex < trimmed.length - 1) {
    return JSON.stringify([trimmed.slice(0, slashIndex), trimmed.slice(slashIndex + 1)]);
  }
  const matching = advertisedValues.filter((raw) => parseDshAcpModelValue(raw)?.model === trimmed);
  if (matching.length === 1 && matching[0] !== undefined) return matching[0];
  return JSON.stringify(["deepseek-official", trimmed]);
}

export interface DshDiscoveredCatalog {
  readonly models: ReadonlyArray<ServerProviderModel>;
  readonly subProviders: ReadonlyArray<ServerProviderSubProvider>;
  readonly currentModelSlug: string | undefined;
}

export function extractDshCatalogFromConfigOptions(
  configOptions: ReadonlyArray<EffectAcpSchema.SessionConfigOption>,
): DshDiscoveredCatalog {
  const modelOption = findModelConfigOption(configOptions);
  if (modelOption === undefined) {
    return { models: [], subProviders: [], currentModelSlug: undefined };
  }
  const descriptors = acpProviderOptionDescriptors({ configOptions, modeState: undefined });
  const capabilities =
    descriptors.length > 0
      ? createModelCapabilities({ optionDescriptors: descriptors })
      : DSH_BASELINE_MODEL_CAPABILITIES;
  const models: Array<ServerProviderModel> = [];
  const subProviders: Array<ServerProviderSubProvider> = [];
  const seenSlugs = new Set<string>();
  const seenGroups = new Set<string>();

  const pushChoice = (choice: EffectAcpSchema.SessionConfigSelectOption, subProvider?: string) => {
    const parsed = parseDshAcpModelValue(choice.value);
    const slug = parsed?.slug ?? choice.value;
    if (slug.length === 0 || seenSlugs.has(slug)) return;
    seenSlugs.add(slug);
    models.push({
      slug,
      name: choice.name.trim() || parsed?.model || slug,
      ...(subProvider ? { subProvider } : {}),
      isCustom: false,
      capabilities,
    });
  };

  for (const entry of modelOption.options) {
    if ("value" in entry) {
      pushChoice(entry);
    } else {
      const groupName = entry.name.trim() || entry.groupId;
      if (groupName.length > 0 && !seenGroups.has(groupName)) {
        seenGroups.add(groupName);
        subProviders.push({ name: groupName });
      }
      for (const choice of entry.options) {
        pushChoice(choice, groupName || undefined);
      }
    }
  }
  const currentModelSlug =
    parseDshAcpModelValue(modelOption.currentValue)?.slug ??
    (modelOption.currentValue || undefined);
  return { models, subProviders, currentModelSlug };
}

export const applyDshModelSelection = Effect.fn("DshAcpSupport.applyModelSelection")(function* (
  runtime: AcpSessionRuntime.AcpSessionRuntime["Service"],
  modelSelection: ModelSelection,
): Effect.fn.Return<string | undefined, EffectAcpErrors.AcpError> {
  const modelOption = findModelConfigOption(yield* runtime.getConfigOptions);
  const current = modelOption?.currentValue;
  const selected = modelSelection.model.trim();
  if (selected.length === 0 || selected === DSH_DEFAULT_MODEL_SLUG) {
    return current;
  }
  const advertised = modelOption ? collectSessionConfigOptionValues(modelOption) : [];
  const target = toDshAcpModelValue(selected, advertised);
  if (target === current) return current;
  yield* runtime.setConfigOption(modelOption?.id ?? DSH_MODEL_CONFIG_ID, target, {
    allowUnlistedValue: true,
  });
  return target;
});

export function parseNodeVersion(raw: string): string | null {
  return raw.trim().match(/^v?(\d+\.\d+\.\d+)/)?.[1] ?? null;
}

export function isDshNodeVersionSupported(version: string): boolean {
  return compareSemverVersions(version, DSH_MIN_NODE_VERSION) >= 0;
}

export interface DshAcpRuntimeInput extends Omit<
  AcpSessionRuntime.AcpSessionRuntimeOptions,
  "authMethodId" | "spawn" | "cancelBehavior"
> {
  readonly settings: Pick<DshSettings, "binaryPath" | "launchArgs">;
  readonly environment: NodeJS.ProcessEnv;
  readonly permissionMode: DshPermissionMode;
}

export const makeDshAcpRuntime = Effect.fn("DshAcpSupport.makeRuntime")(function* (
  input: DshAcpRuntimeInput,
): Effect.fn.Return<
  AcpSessionRuntime.AcpSessionRuntime["Service"],
  EffectAcpErrors.AcpError,
  ChildProcessSpawner.ChildProcessSpawner | SecureRandom.SecureRandom | Scope.Scope
> {
  const { settings, environment, permissionMode, ...runtimeOptions } = input;
  const context = yield* Layer.build(
    AcpSessionRuntime.layer({
      ...runtimeOptions,
      spawn: {
        command: settings.binaryPath || "dsh",
        args: buildDshAcpArgs(settings.launchArgs),
        cwd: input.cwd,
        env: { ...environment, DSH_PERMISSION_MODE: permissionMode },
      },
      cancelBehavior: DSH_ACP_CANCEL_BEHAVIOR,
    }),
  );
  const runtime = yield* Effect.service(AcpSessionRuntime.AcpSessionRuntime).pipe(
    Effect.provide(context),
  );
  return withDshLaunchModeGuard(runtime, permissionMode);
});
