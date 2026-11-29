import * as NodeServices from "@effect/platform-node/NodeServices";
import { AntigravitySettings } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as AntigravityInstallation from "./AntigravityInstallation.ts";
import { ANTIGRAVITY_AUTH_BROWSER_MARKER } from "./antigravityAuthSupport.ts";
import {
  parseAntigravityUsageOutput,
  queryAntigravitySubscriptionUsage,
} from "./antigravitySubscriptionUsage.ts";

const checkedAt = "2026-11-29T12:00:00.000Z";
const decodeAntigravitySettings = Schema.decodeSync(AntigravitySettings);
const preflightStderrLine = `${ANTIGRAVITY_AUTH_BROWSER_MARKER}"https://example.invalid/t3-antigravity-browser-preflight"\n`;

const fakeInstallation: AntigravityInstallation.AntigravityInstallation["Service"] = {
  managedDirectory: "",
  resolve: () => Effect.die("unused"),
  acquire: () => Effect.die("acquire should not be called"),
  compatibility: () => Effect.die("unused"),
  start: Effect.die("unused"),
  cancel: () => Effect.die("unused"),
  state: Effect.die("unused"),
  changes: Stream.empty,
  checkForUpdate: Effect.die("unused"),
  remove: () => Effect.die("unused"),
};

function fakeInstallationWith(
  version: string | null,
  executablePath = "/fake/agy",
): AntigravityInstallation.AntigravityInstallation["Service"] {
  return {
    ...fakeInstallation,
    acquire: () =>
      Effect.succeed({
        executablePath,
        version,
        source: "path",
        managedVersionDirectory: null,
      }),
  };
}

function makeExitedHandle(input: {
  readonly stdoutText?: string;
  readonly stderrText?: string;
  readonly exitCode?: number;
}) {
  return ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(input.exitCode ?? 0)),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    unref: Effect.succeed(Effect.void),
    stdin: Sink.drain,
    stdout: input.stdoutText ? Stream.encodeText(Stream.make(input.stdoutText)) : Stream.empty,
    stderr: input.stderrText ? Stream.encodeText(Stream.make(input.stderrText)) : Stream.empty,
    all: Stream.empty,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
  });
}

function makeAntigravityUsageSpawner(
  onUsageCommand: (
    command: ChildProcess.StandardCommand,
  ) => Effect.Effect<ChildProcessSpawner.ChildProcessHandle>,
) {
  return ChildProcessSpawner.make((command) => {
    if (!ChildProcess.isStandardCommand(command)) {
      return Effect.die("unexpected non-standard command");
    }
    if (
      command.args.some(
        (arg) => typeof arg === "string" && arg.includes("t3-antigravity-browser-preflight"),
      )
    ) {
      return Effect.succeed(makeExitedHandle({ stderrText: preflightStderrLine }));
    }
    return onUsageCommand(command);
  });
}

it.layer(NodeServices.layer)("antigravitySubscriptionUsage", (it) => {
  it("parses structured command.data usage groups and filters disabled buckets", () => {
    const usage = parseAntigravityUsageOutput(
      JSON.stringify({
        command: {
          name: "usage",
          data: {
            groups: [
              {
                displayName: "Gemini",
                buckets: [
                  {
                    id: "gemini_5h",
                    window: "5h",
                    remaining_fraction: 0.62,
                    reset_time: "2026-11-29T16:00:00Z",
                  },
                  {
                    id: "gemini_weekly",
                    window: "weekly",
                    remainingFraction: 0.25,
                    resetTime: "2026-12-03T00:00:00Z",
                  },
                  {
                    id: "gemini_disabled",
                    disabled: true,
                    remaining_fraction: 0.5,
                  },
                ],
              },
              {
                name: "Claude",
                buckets: [
                  {
                    displayName: "Claude Sonnet",
                    remaining_fraction: 0.1,
                    reset_time: "1970-01-01T00:00:00Z",
                  },
                ],
              },
            ],
          },
        },
      }),
      checkedAt,
    );

    assert.deepStrictEqual(usage, {
      checkedAt,
      source: "manual",
      windows: [
        {
          id: "gemini_5h",
          kind: "session",
          label: "Gemini · 5h",
          windowDurationMins: 300,
          usedPercent: 38,
          resetsAt: "2026-11-29T16:00:00.000Z",
        },
        {
          id: "gemini_weekly",
          kind: "weekly",
          label: "Gemini · Weekly",
          windowDurationMins: 10_080,
          usedPercent: 75,
          resetsAt: "2026-12-03T00:00:00.000Z",
        },
        {
          id: "claude_claude_sonnet",
          kind: "other",
          label: "Claude · Claude Sonnet",
          usedPercent: 90,
        },
      ],
    });
  });

  it("rejects unstructured output to prevent slash-command prompt leaks", () => {
    const plain = parseAntigravityUsageOutput("Sure, here is your prompt response.", checkedAt);
    assert.strictEqual(plain.unavailable?.reason, "probeFailed");
    const responseEnvelope = parseAntigravityUsageOutput(
      JSON.stringify({ response: "hello from model" }),
      checkedAt,
    );
    assert.strictEqual(responseEnvelope.unavailable?.reason, "probeFailed");
  });

  it.effect(
    "rejects API-key auth modes and missing personal credentials without spawning agy",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const home = yield* HostProcess.HomeDirectory;
          const profileDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-agy-usage-test-" });
          const runtimeTempDir = path.join(profileDir, "tmp");
          let spawned = 0;

          const mockSpawner = ChildProcessSpawner.make(() => {
            spawned += 1;
            return Effect.die("agy should not spawn");
          });

          const apiKeyUsage = yield* queryAntigravitySubscriptionUsage({
            settings: decodeAntigravitySettings({ enabled: true }),
            auth: { authMethod: "gemini-api-key", apiKey: "fake", gcpProject: "", gcpLocation: "" },
            profileDirectory: profileDir,
            runtimeTempDirectory: runtimeTempDir,
            processEnvironment: {},
            userHome: home,
            installation: fakeInstallation,
          }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, mockSpawner));

          assert.strictEqual(apiKeyUsage.unavailable?.reason, "unsupported");

          const noTokenUsage = yield* queryAntigravitySubscriptionUsage({
            settings: decodeAntigravitySettings({ enabled: true }),
            auth: { authMethod: "oauth-personal", apiKey: "", gcpProject: "", gcpLocation: "" },
            profileDirectory: profileDir,
            runtimeTempDirectory: runtimeTempDir,
            processEnvironment: {},
            userHome: home,
            installation: fakeInstallation,
          }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, mockSpawner));

          assert.strictEqual(noTokenUsage.unavailable?.reason, "unauthenticated");
          assert.strictEqual(spawned, 0);
        }),
      ),
  );

  it.effect("rejects Antigravity CLI versions older than 1.1.11 without running /usage", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* HostProcess.HomeDirectory;
        const profileDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-agy-old-ver-" });
        const runtimeTempDir = path.join(profileDir, "tmp");
        yield* fs.makeDirectory(path.join(profileDir, "antigravity-acp"), { recursive: true });
        yield* fs.writeFileString(path.join(profileDir, "antigravity-acp", "acp_token.json"), "{}");

        let usageSpawns = 0;
        const spawner = makeAntigravityUsageSpawner(() => {
          usageSpawns += 1;
          return Effect.die("unexpected /usage spawn for old CLI");
        });

        const usage = yield* queryAntigravitySubscriptionUsage({
          settings: decodeAntigravitySettings({ enabled: true }),
          auth: { authMethod: "oauth-personal", apiKey: "", gcpProject: "", gcpLocation: "" },
          profileDirectory: profileDir,
          runtimeTempDirectory: runtimeTempDir,
          processEnvironment: {},
          userHome: home,
          installation: fakeInstallationWith("1.0.9"),
        }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));

        assert.strictEqual(usage.unavailable?.reason, "unsupported");
        assert.strictEqual(usageSpawns, 0);
      }),
    ),
  );

  it.effect(
    "isolates GEMINI_HOME and TMPDIR, links antigravity-cli while running, and cleans temp home",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const home = yield* HostProcess.HomeDirectory;
          const platform = yield* HostProcess.Platform;
          const profileDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-agy-usage-run-" });
          const runtimeTempDir = path.join(profileDir, "tmp");
          const acpDir = path.join(profileDir, "antigravity-acp");
          const tokenPath = path.join(acpDir, "acp_token.json");
          yield* fs.makeDirectory(acpDir, { recursive: true });
          yield* fs.writeFileString(tokenPath, '{"refresh_token":"ok"}');

          let capturedHome: string | undefined;
          let capturedGeminiHome: string | undefined;
          let capturedTemp: string | undefined;
          let capturedLinkTarget: string | undefined;

          const spawner = makeAntigravityUsageSpawner((command) =>
            Effect.gen(function* () {
              const env = command.options.env ?? {};
              capturedHome = typeof env.HOME === "string" ? env.HOME : undefined;
              capturedGeminiHome =
                typeof env.GEMINI_HOME === "string" ? env.GEMINI_HOME : undefined;
              const tempValue = platform === "win32" ? env.TMP : env.TMPDIR;
              capturedTemp = typeof tempValue === "string" ? tempValue : undefined;
              if (capturedGeminiHome) {
                capturedLinkTarget = yield* fs
                  .readLink(path.join(capturedGeminiHome, "antigravity-cli"))
                  .pipe(Effect.orDie);
              }
              return makeExitedHandle({
                stdoutText: JSON.stringify({
                  command: {
                    name: "usage",
                    data: {
                      groups: [
                        {
                          displayName: "Gemini",
                          buckets: [{ id: "gemini_5h", window: "5h", remaining_fraction: 0.7 }],
                        },
                      ],
                    },
                  },
                }),
              });
            }),
          );

          const usage = yield* queryAntigravitySubscriptionUsage({
            settings: decodeAntigravitySettings({ enabled: true }),
            auth: { authMethod: "oauth-personal", apiKey: "", gcpProject: "", gcpLocation: "" },
            profileDirectory: profileDir,
            runtimeTempDirectory: runtimeTempDir,
            processEnvironment: {},
            userHome: home,
            installation: fakeInstallationWith("1.5.7"),
          }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));

          assert.isUndefined(usage.unavailable);
          assert.strictEqual(usage.windows[0]?.usedPercent, 30);
          assert.isDefined(capturedHome);
          assert.strictEqual(capturedGeminiHome, path.join(capturedHome!, ".gemini"));
          assert.strictEqual(capturedTemp, path.join(capturedHome!, "tmp"));
          assert.strictEqual(capturedLinkTarget, acpDir);
          assert.strictEqual(yield* fs.exists(capturedHome!), false);
          assert.strictEqual(yield* fs.exists(tokenPath), true);
        }),
      ),
  );

  it.effect("aborts early and returns unauthenticated when agy prompts for login on stderr", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* HostProcess.HomeDirectory;
        const profileDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-agy-auth-prompt-" });
        const runtimeTempDir = path.join(profileDir, "tmp");
        const acpDir = path.join(profileDir, "antigravity-acp");
        yield* fs.makeDirectory(acpDir, { recursive: true });
        yield* fs.writeFileString(path.join(acpDir, "acp_token.json"), "{}");

        const spawner = makeAntigravityUsageSpawner(() =>
          Effect.gen(function* () {
            const killed = yield* Deferred.make<void>();
            return ChildProcessSpawner.makeHandle({
              pid: ChildProcessSpawner.ProcessId(2),
              exitCode: Deferred.await(killed).pipe(Effect.as(ChildProcessSpawner.ExitCode(0))),
              isRunning: Effect.succeed(true),
              kill: () => Deferred.succeed(killed, undefined).pipe(Effect.asVoid),
              unref: Effect.succeed(Effect.void),
              stdin: Sink.drain,
              stdout: Stream.empty,
              stderr: Stream.encodeText(
                Stream.make("Authentication required\nPlease visit the URL to log in\n"),
              ),
              all: Stream.empty,
              getInputFd: () => Sink.drain,
              getOutputFd: () => Stream.empty,
            });
          }),
        );

        const usage = yield* queryAntigravitySubscriptionUsage({
          settings: decodeAntigravitySettings({ enabled: true }),
          auth: { authMethod: "oauth-personal", apiKey: "", gcpProject: "", gcpLocation: "" },
          profileDirectory: profileDir,
          runtimeTempDirectory: runtimeTempDir,
          processEnvironment: {},
          userHome: home,
          installation: fakeInstallationWith("1.5.7"),
        }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));

        assert.strictEqual(usage.unavailable?.reason, "unauthenticated");
      }),
    ),
  );
});
