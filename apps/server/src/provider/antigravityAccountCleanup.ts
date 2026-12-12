import {
  AntigravitySettings,
  ProviderDriverKind,
  ProviderInstanceId,
  type AntigravityAuthMethod,
  type ProviderInstanceConfig,
  type ServerSettings,
} from "@t3tools/contracts";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import type * as AntigravityInstallation from "./AntigravityInstallation.ts";
import {
  buildAntigravityAcpSpawnInput,
  prepareAntigravityProfile,
  resolveAntigravityInstanceDirectories,
  type AntigravityAuthConfig,
} from "./antigravityAuthSupport.ts";
import { makeAntigravityAcpRuntime } from "./acp/AntigravityAcpSupport.ts";
import { resolveAntigravityUserHome } from "./Drivers/AntigravitySkills.ts";
import { resolveProviderStatusCachePath } from "./providerStatusCache.ts";

const ANTIGRAVITY_DRIVER = ProviderDriverKind.make("antigravity");
const KEYRING_LOGOUT_TIMEOUT = "30 seconds";

export const ANTIGRAVITY_OAUTH_BUSINESS_BINDING = {
  owner: "provider" as const,
  key: "antigravity:oauth-business:keyring",
};

export function antigravityCredentialBinding(
  authMethod: AntigravityAuthMethod,
  profileDirectory: string,
) {
  if (authMethod === "oauth-business") return ANTIGRAVITY_OAUTH_BUSINESS_BINDING;
  if (authMethod === "oauth-personal") {
    return { owner: "provider" as const, key: `antigravity:profile:${profileDirectory}` };
  }
  return undefined;
}

const decodeAntigravitySettings = Schema.decodeUnknownOption(AntigravitySettings);
const decodeProfileSettings = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ auth: Schema.Struct({ type: Schema.String }) })),
);
const decodeRuntimeModesFile = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ authMethod: Schema.String })),
);
const decodeAcpAuthState = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ methodId: Schema.optional(Schema.String) })),
);

function readConfigAuthMethod(config: unknown): AntigravityAuthMethod {
  const decoded = decodeAntigravitySettings(config ?? {});
  return Option.isSome(decoded) ? decoded.value.authMethod : "oauth-personal";
}

function isAntigravityOauthBusiness(entry: ProviderInstanceConfig | undefined): boolean {
  return (
    entry?.driver === ANTIGRAVITY_DRIVER && readConfigAuthMethod(entry.config) === "oauth-business"
  );
}

export function hasAntigravityOauthBusinessInstance(settings: ServerSettings): boolean {
  return Object.values(settings.providerInstances).some((entry) =>
    isAntigravityOauthBusiness(entry),
  );
}

const removeBestEffort = (
  fs: FileSystem.FileSystem,
  target: string,
  options: { readonly recursive?: boolean } = {},
) =>
  fs
    .remove(target, { ...options, force: true })
    .pipe(
      Effect.catch((error) =>
        Effect.logWarning("Could not remove Antigravity account file.", { target, error }),
      ),
    );

export const readAntigravityStoredAuthMethod = Effect.fn("readAntigravityStoredAuthMethod")(
  function* (profileDirectory: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const settingsText = yield* fs
      .readFileString(path.join(profileDirectory, "antigravity-acp", "settings.json"))
      .pipe(Effect.orElseSucceed(() => undefined));
    if (settingsText !== undefined) {
      const parsed = decodeProfileSettings(settingsText);
      if (Option.isSome(parsed)) return parsed.value.auth.type;
    }
    const modesText = yield* fs
      .readFileString(path.join(profileDirectory, "t3-runtime-modes.json"))
      .pipe(Effect.orElseSucceed(() => undefined));
    if (modesText !== undefined) {
      const parsed = decodeRuntimeModesFile(modesText);
      if (Option.isSome(parsed)) return parsed.value.authMethod;
    }
    return undefined;
  },
);

export const hasPersistedAntigravityOauthBusinessSession = Effect.fn(
  "hasPersistedAntigravityOauthBusinessSession",
)(function* (profileDirectory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const [authStateText, modesText] = yield* Effect.all(
    [
      fs
        .readFileString(
          path.join(profileDirectory, "antigravity-acp", "cache", "acp-auth-state.json"),
        )
        .pipe(Effect.orElseSucceed(() => undefined)),
      fs
        .readFileString(path.join(profileDirectory, "t3-runtime-modes.json"))
        .pipe(Effect.orElseSucceed(() => undefined)),
    ],
    { concurrency: "unbounded" },
  );
  if (authStateText !== undefined) {
    const parsed = decodeAcpAuthState(authStateText);
    if (Option.isSome(parsed) && parsed.value.methodId === "oauth-business") return true;
  }
  if (modesText !== undefined) {
    const parsed = decodeRuntimeModesFile(modesText);
    if (Option.isSome(parsed) && parsed.value.authMethod === "oauth-business") return true;
  }
  return false;
});

/**
 * Moves native session DBs out of `antigravity-acp/` into `archived-usage/` so `agy` cannot read
 * or resume a previous account's conversations while local usage scans still find historical `.db`s.
 */
const archiveAntigravityConversations = Effect.fn("archiveAntigravityConversations")(
  function* (profileDirectory: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const random = yield* SecureRandom.SecureRandom;
    const conversationsDir = path.join(profileDirectory, "antigravity-acp", "conversations");
    const entries = yield* fs
      .readDirectory(conversationsDir)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const dbFiles = entries.filter(
      (name) => name.endsWith(".db") && name !== "conversation_summaries.db",
    );
    if (dbFiles.length > 0) {
      const archiveId = yield* random.uuidV4();
      const archiveDir = path.join(profileDirectory, "archived-usage", archiveId);
      yield* fs.makeDirectory(archiveDir, { recursive: true, mode: 0o700 });
      const entrySet = new Set(entries);
      for (const dbFile of dbFiles) {
        for (const candidate of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) {
          if (!entrySet.has(candidate)) continue;
          const source = path.join(conversationsDir, candidate);
          const destination = path.join(archiveDir, candidate);
          yield* fs.stat(source).pipe(
            Effect.flatMap((info) =>
              info.type !== "File"
                ? Effect.void
                : fs
                    .rename(source, destination)
                    .pipe(
                      Effect.catch(() =>
                        fs
                          .copyFile(source, destination)
                          .pipe(Effect.andThen(removeBestEffort(fs, source))),
                      ),
                    ),
            ),
            Effect.catch((error) =>
              Effect.logWarning("Could not archive Antigravity conversation file.", {
                source,
                error,
              }),
            ),
          );
        }
      }
    }
    yield* removeBestEffort(fs, conversationsDir, { recursive: true });
  },
  Effect.catch((error) =>
    Effect.logWarning("Could not archive Antigravity conversation databases.", { error }),
  ),
);

export const cleanAntigravityAccountData = Effect.fn("cleanAntigravityAccountData")(
  function* (input: { readonly profileDirectory: string; readonly preserveCredentials: boolean }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const acpDir = path.join(input.profileDirectory, "antigravity-acp");
    yield* archiveAntigravityConversations(input.profileDirectory);
    for (const directory of ["brain", "annotations", "log", "cache"]) {
      yield* removeBestEffort(fs, path.join(acpDir, directory), { recursive: true });
    }
    yield* removeBestEffort(fs, path.join(input.profileDirectory, "t3-runtime-modes.json"));
    if (!input.preserveCredentials) {
      for (const file of ["antigravity-oauth-token", "acp_token.json", "settings.json"]) {
        yield* removeBestEffort(fs, path.join(acpDir, file));
      }
    }
  },
);

export const removeAntigravityInstanceFiles = Effect.fn("removeAntigravityInstanceFiles")(
  function* (input: {
    readonly stateDir: string;
    readonly providerStatusCacheDir: string;
    readonly instanceId: ProviderInstanceId;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directories = yield* resolveAntigravityInstanceDirectories(
      input.stateDir,
      input.instanceId,
    );
    const statusCachePath = yield* resolveProviderStatusCachePath({
      cacheDir: input.providerStatusCacheDir,
      instanceId: input.instanceId,
    });
    yield* removeBestEffort(fs, directories.profile, { recursive: true });
    yield* removeBestEffort(fs, directories.runtimeTemp, { recursive: true });
    const tempParent = path.dirname(directories.runtimeTemp);
    const retiredPrefix = `${path.basename(directories.runtimeTemp)}.old-`;
    const tempEntries = yield* fs
      .readDirectory(tempParent)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    for (const entry of tempEntries) {
      if (entry.startsWith(retiredPrefix)) {
        yield* removeBestEffort(fs, path.join(tempParent, entry), { recursive: true });
      }
    }
    yield* removeBestEffort(fs, statusCachePath);
  },
);

export interface AntigravitySettingsRemovalDiff {
  readonly removedInstanceIds: ReadonlyArray<ProviderInstanceId>;
  readonly leftLastOauthBusiness:
    | { readonly instanceId: ProviderInstanceId; readonly entry: ProviderInstanceConfig }
    | undefined;
}

export function diffAntigravitySettingsRemoval(
  previousSettings: ServerSettings | undefined,
  currentSettings: ServerSettings,
): AntigravitySettingsRemovalDiff {
  if (previousSettings === undefined) {
    return { removedInstanceIds: [], leftLastOauthBusiness: undefined };
  }
  const removedInstanceIds: Array<ProviderInstanceId> = [];
  let departedOauthBusiness:
    | { readonly instanceId: ProviderInstanceId; readonly entry: ProviderInstanceConfig }
    | undefined;
  for (const [rawId, previousEntry] of Object.entries(previousSettings.providerInstances)) {
    if (previousEntry.driver !== ANTIGRAVITY_DRIVER) continue;
    const instanceId = ProviderInstanceId.make(rawId);
    const nextEntry = Object.hasOwn(currentSettings.providerInstances, rawId)
      ? currentSettings.providerInstances[instanceId]
      : undefined;
    if (nextEntry === undefined) removedInstanceIds.push(instanceId);
    if (
      departedOauthBusiness === undefined &&
      isAntigravityOauthBusiness(previousEntry) &&
      !isAntigravityOauthBusiness(nextEntry)
    ) {
      departedOauthBusiness = { instanceId, entry: previousEntry };
    }
  }
  const hasRemainingOauthBusiness = Object.values(currentSettings.providerInstances).some((entry) =>
    isAntigravityOauthBusiness(entry),
  );
  return {
    removedInstanceIds,
    leftLastOauthBusiness: hasRemainingOauthBusiness ? undefined : departedOauthBusiness,
  };
}

export const bestEffortAntigravityKeyringLogout = Effect.fn("bestEffortAntigravityKeyringLogout")(
  function* (input: {
    readonly entry: ProviderInstanceConfig;
    readonly installation: AntigravityInstallation.AntigravityInstallation["Service"];
    readonly hostEnvironment?: NodeJS.ProcessEnv;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const decoded = decodeAntigravitySettings(input.entry.config ?? {});
    const settings = Option.isSome(decoded) ? decoded.value : undefined;
    const literalEnv = (input.entry.environment ?? []).flatMap((variable) =>
      typeof variable.value === "string" ? [{ ...variable, value: variable.value }] : [],
    );
    const baseEnv = yield* mergeProviderInstanceEnvironment(literalEnv, input.hostEnvironment);
    const userHome = resolveAntigravityUserHome(
      yield* HostProcess.Platform,
      baseEnv,
      yield* HostProcess.HomeDirectory,
    );
    const auth: AntigravityAuthConfig = {
      authMethod: "oauth-business",
      apiKey: "",
      gcpProject: settings?.gcpProject ?? "",
      gcpLocation: settings?.gcpLocation ?? "",
    };
    const executable = yield* input.installation.acquire(settings?.binaryPath, baseEnv);
    const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-antigravity-keyring-logout-" });
    const profile = yield* prepareAntigravityProfile({
      profileDirectory: tempDir,
      baseEnv,
      auth,
      userHome,
    });
    const runtime = yield* makeAntigravityAcpRuntime({
      cwd: tempDir,
      authMethod: "oauth-business",
      mcpServers: [],
      childProcessSpawner: spawner,
      spawn: buildAntigravityAcpSpawnInput({
        installation: executable,
        profile,
        cwd: tempDir,
        baseEnv,
        auth,
      }),
    });
    const initialized = yield* runtime.initialize();
    if (initialized.agentCapabilities?.auth?.logout) {
      yield* runtime.request("logout", {});
    }
  },
  Effect.scoped,
  Effect.timeoutOption(KEYRING_LOGOUT_TIMEOUT),
  Effect.asVoid,
  Effect.catchCause((cause) =>
    Cause.hasInterruptsOnly(cause)
      ? Effect.interrupt
      : Effect.logWarning("Best-effort Antigravity keyring sign-out did not complete.", { cause }),
  ),
);
