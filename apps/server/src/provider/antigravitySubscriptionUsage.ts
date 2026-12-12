// @effect-diagnostics-next-line nodeBuiltinImport:off - Effect's symlink has no type argument, and Windows needs a junction to link directories.
import * as NodeFSP from "node:fs/promises";

import type { AntigravitySettings, ServerProviderSubscriptionUsage } from "@t3tools/contracts";
import { collectUint8StreamText } from "@t3tools/provider-core/server/collectStreamText";
import { parseCliVersionResult } from "@t3tools/provider-core/server/snapshotProbe";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import {
  antigravityAuthConfigIssue,
  antigravityEnvironment,
  prepareAntigravityProfile,
  type AntigravityAuthConfig,
} from "./antigravityAuthSupport.ts";
import {
  parseAntigravityUsageOutput,
  unavailableAntigravityUsage as unavailableUsage,
} from "./antigravitySubscriptionUsageParser.ts";
import type * as AntigravityInstallation from "./AntigravityInstallation.ts";

export { parseAntigravityUsageOutput };

const MIN_ANTIGRAVITY_USAGE_VERSION = "1.1.11";
const MIN_ANTIGRAVITY_USAGE_SUBCOMMAND_VERSION = "1.5.22";

function antigravityUsageCliArgs(version: string): ReadonlyArray<string> {
  return compareSemverVersions(version, MIN_ANTIGRAVITY_USAGE_SUBCOMMAND_VERSION) >= 0
    ? ["usage", "--json"]
    : [
        "-p",
        "/usage",
        "--output-format",
        "json",
        "--print-timeout",
        "20s",
        "--settings",
        '{"disableSlashCommands":false}',
      ];
}

const VERSION_CHECK_TIMEOUT_MS = 5_000;
const USAGE_COMMAND_TIMEOUT_MS = 25_000;
const MAX_USAGE_OUTPUT_BYTES = 256 * 1024;

const AUTH_PROMPT_PATTERN = /Authentication required|Please visit the URL to log in/i;
const RATE_LIMIT_PATTERN = /\b429\b|RESOURCE_EXHAUSTED|rate[_ ]?limit/i;

const AcpAuthStateFile = Schema.fromJsonString(
  Schema.Struct({
    methodId: Schema.optional(Schema.String),
  }),
);
const decodeAcpAuthState = Schema.decodeUnknownOption(AcpAuthStateFile);

interface AntigravityUsageQueryInput {
  readonly settings: AntigravitySettings;
  readonly auth: AntigravityAuthConfig;
  readonly profileDirectory: string;
  readonly runtimeTempDirectory: string;
  readonly processEnvironment: NodeJS.ProcessEnv;
  readonly userHome: string;
  readonly installation: AntigravityInstallation.AntigravityInstallation["Service"];
}

class AntigravityUsageFsError extends Schema.TaggedError<AntigravityUsageFsError>()(
  "AntigravityUsageFsError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Failed to prepare temporary Antigravity usage link.";
  }
}

const probeAntigravityVersion = Effect.fn("antigravityUsage.probeVersion")(function* (
  executablePath: string,
  env: NodeJS.ProcessEnv,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const child = yield* spawner.spawn(
        ChildProcess.make(executablePath, ["--version"], {
          env,
          extendEnv: false,
          shell: false,
          stdin: "ignore",
          forceKillAfter: "1 second",
        }),
      );
      const [stdout, stderr, code] = yield* Effect.all(
        [
          collectUint8StreamText({ stream: child.stdout, maxBytes: 16 * 1024 }),
          collectUint8StreamText({ stream: child.stderr, maxBytes: 16 * 1024 }),
          child.exitCode.pipe(Effect.map(Number)),
        ],
        { concurrency: "unbounded" },
      );
      return parseCliVersionResult({ stdout: stdout.text, stderr: stderr.text, code });
    }),
  ).pipe(
    Effect.timeoutOption(VERSION_CHECK_TIMEOUT_MS),
    Effect.map(Option.getOrNull),
    Effect.orElseSucceed(() => null),
  );
});

const hasPersonalAntigravityCredential = Effect.fn("antigravityUsage.hasPersonalCredential")(
  function* (profileDirectory: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const acpDir = path.join(profileDirectory, "antigravity-acp");
    const [cliTokenExists, acpTokenExists, acpAuthStateText] = yield* Effect.all(
      [
        fs
          .exists(path.join(acpDir, "antigravity-oauth-token"))
          .pipe(Effect.orElseSucceed(() => false)),
        fs.exists(path.join(acpDir, "acp_token.json")).pipe(Effect.orElseSucceed(() => false)),
        fs
          .readFileString(path.join(acpDir, "cache", "acp-auth-state.json"))
          .pipe(Effect.orElseSucceed((): string | undefined => undefined)),
      ],
      { concurrency: "unbounded" },
    );
    if (cliTokenExists || acpTokenExists) return true;
    const authState =
      acpAuthStateText === undefined ? Option.none() : decodeAcpAuthState(acpAuthStateText);
    return Option.isSome(authState) && authState.value.methodId === "oauth-personal";
  },
);

const collectStreamWatchingAuth = Effect.fn("antigravityUsage.collectStreamWatchingAuth")(
  function* <E>(
    stream: Stream.Stream<Uint8Array, E>,
    maxBytes: number,
    authRequired: Deferred.Deferred<void>,
  ) {
    let bytes = 0;
    let truncated = false;
    const chunks: string[] = [];
    const scanDecoder = new TextDecoder();
    const captureDecoder = new TextDecoder();
    let scannedTail = "";
    yield* Stream.runForEach(stream, (chunk) =>
      Effect.gen(function* () {
        const text = scanDecoder.decode(chunk, { stream: true });
        const windowText = scannedTail + text;
        if (AUTH_PROMPT_PATTERN.test(windowText)) {
          yield* Deferred.succeed(authRequired, undefined);
        }
        scannedTail = windowText.slice(-128);
        if (bytes < maxBytes) {
          const remaining = maxBytes - bytes;
          const slice = chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk;
          bytes += slice.byteLength;
          chunks.push(captureDecoder.decode(slice, { stream: true }));
          if (chunk.byteLength > remaining) truncated = true;
        } else {
          truncated = true;
        }
      }),
    );
    const tail = captureDecoder.decode();
    if (tail) chunks.push(tail);
    return { text: chunks.join(""), truncated };
  },
);

const linkDirectoryScoped = Effect.fn("antigravityUsage.linkDirectoryScoped")(function* (
  target: string,
  linkPath: string,
  linkType: "dir" | "junction",
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(path.dirname(linkPath), { recursive: true, mode: 0o700 });
  yield* Effect.tryPromise({
    try: () => NodeFSP.symlink(target, linkPath, linkType),
    catch: (cause) => new AntigravityUsageFsError({ cause }),
  });
  yield* Effect.addFinalizer(() =>
    Effect.tryPromise({
      try: () => NodeFSP.unlink(linkPath),
      catch: (cause) => new AntigravityUsageFsError({ cause }),
    }).pipe(Effect.ignore),
  );
});

const buildIsolatedUsageHome = Effect.fn("antigravityUsage.buildIsolatedUsageHome")(
  function* (input: {
    readonly runtimeTempDirectory: string;
    readonly acpDirectory: string;
    readonly userHome: string;
    readonly platform: NodeJS.Platform;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(input.runtimeTempDirectory, { recursive: true, mode: 0o700 });
    const tempHome = yield* fs.makeTempDirectoryScoped({
      directory: input.runtimeTempDirectory,
      prefix: "t3-agy-usage-",
    });
    const geminiDir = path.join(tempHome, ".gemini");
    const tempDir = path.join(tempHome, "tmp");
    yield* fs.makeDirectory(geminiDir, { recursive: true, mode: 0o700 });
    yield* fs.makeDirectory(tempDir, { recursive: true, mode: 0o700 });
    const linkType = input.platform === "win32" ? "junction" : "dir";
    yield* linkDirectoryScoped(
      input.acpDirectory,
      path.join(geminiDir, "antigravity-cli"),
      linkType,
    );
    if (input.platform === "darwin") {
      const userKeychains = path.join(input.userHome, "Library", "Keychains");
      if (yield* fs.exists(userKeychains).pipe(Effect.orElseSucceed(() => false))) {
        // Security.framework resolves login.keychain-db under $HOME/Library/Keychains.
        yield* linkDirectoryScoped(
          userKeychains,
          path.join(tempHome, "Library", "Keychains"),
          "dir",
        );
      }
    }
    return { tempHome, geminiDir, tempDir };
  },
);

function buildUsageEnv(
  baseEnv: NodeJS.ProcessEnv,
  isolated: { readonly tempHome: string; readonly geminiDir: string; readonly tempDir: string },
  platform: NodeJS.Platform,
): NodeJS.ProcessEnv {
  const { DISPLAY: _display, WAYLAND_DISPLAY: _wayland, ...rest } = baseEnv;
  return {
    ...rest,
    HOME: isolated.tempHome,
    GEMINI_HOME: isolated.geminiDir,
    ...(platform === "win32"
      ? { USERPROFILE: isolated.tempHome, TEMP: isolated.tempDir, TMP: isolated.tempDir }
      : { TMPDIR: isolated.tempDir }),
  };
}

const spawnAntigravityUsageCli = Effect.fn("antigravityUsage.spawnCli")(function* (input: {
  readonly executablePath: string;
  readonly args: ReadonlyArray<string>;
  readonly tempHome: string;
  readonly usageEnv: NodeJS.ProcessEnv;
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const authRequired = yield* Deferred.make<void>();
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const child = yield* spawner.spawn(
        ChildProcess.make(input.executablePath, [...input.args], {
          cwd: input.tempHome,
          env: input.usageEnv,
          extendEnv: false,
          shell: false,
          stdin: "ignore",
          forceKillAfter: "1 second",
        }),
      );
      const collect = Effect.all(
        [
          collectStreamWatchingAuth(child.stdout, MAX_USAGE_OUTPUT_BYTES, authRequired),
          collectStreamWatchingAuth(child.stderr, MAX_USAGE_OUTPUT_BYTES, authRequired),
          child.exitCode.pipe(Effect.map(Number)),
        ],
        { concurrency: "unbounded" },
      );
      return yield* Effect.raceFirst(
        collect.pipe(Effect.map((result) => ({ kind: "completed" as const, result }))),
        Deferred.await(authRequired).pipe(Effect.as({ kind: "authRequired" as const })),
      );
    }),
  );
});

function interpretAntigravityOutcome(
  commandOutcome:
    | { readonly kind: "authRequired" }
    | {
        readonly kind: "completed";
        readonly result: readonly [
          { readonly text: string; readonly truncated: boolean },
          { readonly text: string; readonly truncated: boolean },
          number,
        ];
      },
  checkedAt: string,
): ServerProviderSubscriptionUsage {
  if (commandOutcome.kind === "authRequired") {
    return unavailableUsage({
      checkedAt,
      reason: "unauthenticated",
      message: "Sign in to Antigravity in Settings before checking usage.",
    });
  }
  const [stdout, stderr, exitCode] = commandOutcome.result;
  if (AUTH_PROMPT_PATTERN.test(stdout.text) || AUTH_PROMPT_PATTERN.test(stderr.text)) {
    return unavailableUsage({
      checkedAt,
      reason: "unauthenticated",
      message: "Sign in to Antigravity in Settings before checking usage.",
    });
  }
  if (RATE_LIMIT_PATTERN.test(stderr.text) || RATE_LIMIT_PATTERN.test(stdout.text)) {
    return unavailableUsage({
      checkedAt,
      reason: "rateLimited",
      message: "Antigravity usage check was rate-limited. Wait before checking again.",
    });
  }
  if (stdout.truncated) {
    return unavailableUsage({
      checkedAt,
      reason: "probeFailed",
      message: "Antigravity /usage output exceeded the response size limit.",
    });
  }
  const parsed = parseAntigravityUsageOutput(stdout.text, checkedAt);
  if (exitCode !== 0 && parsed.unavailable) {
    return unavailableUsage({
      checkedAt,
      reason: "probeFailed",
      message: `Antigravity /usage exited with status ${exitCode}.`,
    });
  }
  return parsed;
}

const runAntigravityUsageCli = Effect.fn("antigravityUsage.runCli")(function* (
  input: AntigravityUsageQueryInput & { readonly checkedAt: string },
) {
  const platform = yield* HostProcess.Platform;
  const executable = yield* input.installation.acquire(
    input.settings.binaryPath,
    input.processEnvironment,
  );
  const profile = yield* prepareAntigravityProfile({
    profileDirectory: input.profileDirectory,
    baseEnv: input.processEnvironment,
    auth: input.auth,
    userHome: input.userHome,
    tempDirectory: input.runtimeTempDirectory,
  });
  const baseEnv = antigravityEnvironment(
    profile,
    input.processEnvironment,
    input.auth,
    input.runtimeTempDirectory,
  );
  const isolated = yield* buildIsolatedUsageHome({
    runtimeTempDirectory: input.runtimeTempDirectory,
    acpDirectory: profile.acpDirectory,
    userHome: input.userHome,
    platform,
  });
  const usageEnv = buildUsageEnv(baseEnv, isolated, platform);
  const version =
    executable.version ?? (yield* probeAntigravityVersion(executable.executablePath, usageEnv));
  if (!version || compareSemverVersions(version, MIN_ANTIGRAVITY_USAGE_VERSION) < 0) {
    return unavailableUsage({
      checkedAt: input.checkedAt,
      reason: "unsupported",
      message: `Antigravity CLI ${MIN_ANTIGRAVITY_USAGE_VERSION} or newer is required for non-interactive /usage queries.`,
    });
  }
  const commandOutcome = yield* spawnAntigravityUsageCli({
    executablePath: executable.executablePath,
    args: antigravityUsageCliArgs(version),
    tempHome: isolated.tempHome,
    usageEnv,
  });
  return interpretAntigravityOutcome(commandOutcome, input.checkedAt);
});

/**
 * Executes `agy usage --json` (CLI >= 1.5.22) or `agy -p /usage --output-format json` in an
 * isolated `$HOME` linked to the instance's profile directory. Pre-checks auth mode, CLI version
 * >= 1.1.11, and personal token presence so `/usage` cannot fall back to a model prompt or block
 * on an interactive login prompt.
 */
export const queryAntigravitySubscriptionUsage = Effect.fn("queryAntigravitySubscriptionUsage")(
  function* (
    input: AntigravityUsageQueryInput,
  ): Effect.fn.Return<
    ServerProviderSubscriptionUsage,
    never,
    ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path
  > {
    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    if (!input.settings.enabled) {
      return unavailableUsage({
        checkedAt,
        reason: "unsupported",
        message: "Antigravity is disabled in AgentVela settings.",
      });
    }
    if (input.auth.authMethod !== "oauth-personal" && input.auth.authMethod !== "oauth-business") {
      return unavailableUsage({
        checkedAt,
        reason: "unsupported",
        message: "Subscription limits only apply to Google-authenticated Antigravity instances.",
      });
    }
    const configIssue = antigravityAuthConfigIssue(input.auth);
    if (configIssue !== null) {
      return unavailableUsage({ checkedAt, reason: "unauthenticated", message: configIssue });
    }
    if (
      input.auth.authMethod === "oauth-personal" &&
      !(yield* hasPersonalAntigravityCredential(input.profileDirectory))
    ) {
      return unavailableUsage({
        checkedAt,
        reason: "unauthenticated",
        message: "Sign in to Antigravity in Settings before checking usage.",
      });
    }

    const result = yield* runAntigravityUsageCli({ ...input, checkedAt }).pipe(
      Effect.scoped,
      Effect.timeout(USAGE_COMMAND_TIMEOUT_MS),
      Effect.result,
    );
    if (Result.isSuccess(result)) return result.success;
    const error = result.failure;
    if (Cause.isTimeoutError(error)) {
      return unavailableUsage({
        checkedAt,
        reason: "probeFailed",
        message: "Antigravity CLI timed out while reading subscription usage.",
      });
    }
    const detail = error instanceof Error ? error.message : String(error);
    return unavailableUsage({
      checkedAt,
      reason: RATE_LIMIT_PATTERN.test(detail) ? "rateLimited" : "probeFailed",
      message: "Could not read Antigravity subscription usage.",
    });
  },
);
