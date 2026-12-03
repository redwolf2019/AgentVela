import * as Path from "effect/Path";
import * as Effect from "effect/Effect";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import type { ProviderInstanceEnvironment, ServerSettings } from "@t3tools/contracts";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import { parseCliArgs } from "@t3tools/shared/cliArgs";

export interface LocalUsageSourcePlan {
  readonly provider: string;
  readonly instanceIds: readonly string[];
  readonly root: string | null;
  readonly kind: "transcript" | "opencode" | "antigravity" | "unsupported";
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
const sourceKey = (provider: string, root: string | null) =>
  `${provider.length}:${provider}${root ?? ""}`;

function piDirectories(
  config: Record<string, unknown>,
  env: NodeJS.ProcessEnv,
  home: string,
  path: Path.Path,
) {
  const resolve = (value: string) => path.resolve(expandHomePath(value, home));
  const root = env.PI_CODING_AGENT_SESSION_DIR
    ? resolve(env.PI_CODING_AGENT_SESSION_DIR)
    : path.join(resolve(env.PI_CODING_AGENT_DIR || path.join(home, ".pi", "agent")), "sessions");
  const custom = parseCliArgs(text(config.launchArgs)).flags["session-dir"];
  return custom ? [root, resolve(custom)] : [root];
}

function configuredRoots(value: string | undefined, home: string, path: Path.Path) {
  return (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => path.resolve(expandHomePath(entry, home)));
}

function rootsFor(
  provider: string,
  config: Record<string, unknown>,
  env: NodeJS.ProcessEnv,
  home: string,
  path: Path.Path,
) {
  const resolve = (value: string) => path.resolve(expandHomePath(value, home));
  if (provider === "codex") {
    const root = resolve(
      text(config.homePath) ||
        (config.setupMode !== "managed" ? env.CODEX_HOME : undefined) ||
        path.join(home, ".codex"),
    );
    return [path.join(root, "sessions"), path.join(root, "archived_sessions")];
  }
  if (provider === "claude")
    return [
      path.join(
        resolve(text(config.homePath) || env.CLAUDE_CONFIG_DIR || path.join(home, ".claude")),
        "projects",
      ),
    ];
  if (provider === "grok")
    return [path.join(resolve(env.GROK_HOME || path.join(home, ".grok")), "sessions")];
  if (provider === "pi") return piDirectories(config, env, home, path);
  if (provider === "opencode") {
    const configured = configuredRoots(env.OPENCODE_DATA_DIR, home, path);
    const data =
      env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME)
        ? env.XDG_DATA_HOME
        : path.join(home, ".local", "share");
    return configured.length ? configured : [path.join(data, "opencode")];
  }
  if (provider === "antigravity") return antigravityUsageRoots(env, home, path);
  return [];
}

export function antigravityUsageRoots(env: NodeJS.ProcessEnv, home: string, path: Path.Path) {
  const configured = configuredRoots(env.ANTIGRAVITY_DATA_DIR, home, path);
  return configured.length
    ? configured
    : [
        ...[
          "antigravity",
          "antigravity-cli",
          "antigravity-ide",
          "antigravity-backup",
          "antigravity-acp",
        ].map((name) => path.join(home, ".gemini", name)),
        path.join(home, ".config", "antigravity"),
      ];
}

const PATH_VARIABLES: Readonly<Record<string, readonly string[]>> = {
  codex: ["CODEX_HOME"],
  claude: ["CLAUDE_CONFIG_DIR"],
  grok: ["GROK_HOME"],
  pi: ["PI_CODING_AGENT_DIR", "PI_CODING_AGENT_SESSION_DIR"],
  opencode: ["OPENCODE_DATA_DIR", "XDG_DATA_HOME"],
  antigravity: ["ANTIGRAVITY_DATA_DIR"],
};

function unresolvedPath(
  provider: string,
  environment: ProviderInstanceEnvironment | undefined,
  windows: boolean,
) {
  const names = ["HOME", "USERPROFILE", ...(PATH_VARIABLES[provider] ?? [])];
  return (
    environment?.some(
      (entry) =>
        typeof entry.value !== "string" &&
        names.includes(windows ? entry.name.toUpperCase() : entry.name),
    ) ?? false
  );
}

function sourceKind(provider: string, root: string | null): LocalUsageSourcePlan["kind"] {
  if (root === null) return "unsupported";
  return provider === "opencode" || provider === "antigravity" ? provider : "transcript";
}

function defaultCliSources(env: NodeJS.ProcessEnv, home: string, path: Path.Path) {
  return new Map<string, LocalUsageSourcePlan>(
    ["codex", "claude"].flatMap((provider) =>
      rootsFor(provider, {}, env, home, path).map((root) => [
        sourceKey(provider, root),
        { provider, root, instanceIds: [], kind: sourceKind(provider, root) },
      ]),
    ),
  );
}

export const makeLocalUsageSources = Effect.fn("LocalUsageSources.make")(function* (
  stateDir: string,
) {
  const path = yield* Path.Path;
  const processEnv = yield* HostProcess.Environment;
  const hostHome = yield* HostProcess.HomeDirectory;
  const platform = yield* HostProcess.Platform;
  return Effect.fn("LocalUsageSources.resolve")(function* (settings: ServerSettings) {
    const sources = defaultCliSources(processEnv, hostHome, path);
    for (const [instanceId, instance] of Object.entries(settings.providerInstances)) {
      const environment = yield* mergeProviderInstanceEnvironment(
        instance.environment,
        processEnv,
      ).pipe(
        Effect.provideService(HostProcess.HomeDirectory, hostHome),
        Effect.provideService(HostProcess.Platform, platform),
      );
      const home = (platform === "win32" ? environment.USERPROFILE : environment.HOME) || hostHome;
      const driver = String(instance.driver);
      const provider = driver === "claudeAgent" ? "claude" : driver;
      const unavailable = unresolvedPath(provider, instance.environment, platform === "win32");
      const roots = [
        ...new Set([
          ...rootsFor(provider, {}, processEnv, hostHome, path),
          ...(unavailable
            ? [null]
            : rootsFor(provider, object(instance.config), environment, home, path)),
          ...(driver === "antigravity" ? [path.join(stateDir, "providers", "antigravity")] : []),
        ]),
      ];
      for (const root of roots.length ? roots : [null]) {
        const key = sourceKey(provider, root);
        const previous = sources.get(key);
        sources.set(key, {
          provider,
          root,
          instanceIds: [...(previous?.instanceIds ?? []), instanceId],
          kind: sourceKind(provider, root),
        });
      }
    }
    return [...sources.values()];
  });
});
