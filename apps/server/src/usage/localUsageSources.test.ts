import { expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as NodePath from "@effect/platform-node/NodePath";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { makeLocalUsageSources } from "./localUsageSources.ts";

it.effect("discovers terminal history without explicit Codex or Claude instances", () =>
  Effect.gen(function* () {
    const sources = yield* makeLocalUsageSources("/state");
    const plans = yield* sources({
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [ProviderInstanceId.make("antigravity")]: {
          driver: ProviderDriverKind.make("antigravity"),
          config: {},
        },
      },
    });
    expect(plans).toEqual(
      expect.arrayContaining([
        {
          provider: "codex",
          root: "/home/test/.codex/sessions",
          kind: "transcript",
          instanceIds: [],
        },
        {
          provider: "codex",
          root: "/home/test/.codex/archived_sessions",
          kind: "transcript",
          instanceIds: [],
        },
        {
          provider: "claude",
          root: "/home/test/.claude/projects",
          kind: "transcript",
          instanceIds: [],
        },
      ]),
    );
  }).pipe(
    Effect.provide(NodePath.layerPosix),
    Effect.provideService(HostProcess.Platform, "linux"),
    Effect.provideService(HostProcess.HomeDirectory, "/home/test"),
    Effect.provideService(HostProcess.Environment, {}),
  ),
);

it.effect("maps the registered Claude driver to local Claude history", () =>
  Effect.gen(function* () {
    const sources = yield* makeLocalUsageSources("/state");
    const plans = yield* sources({
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [ProviderInstanceId.make("claudeAgent")]: {
          driver: ProviderDriverKind.make("claudeAgent"),
          config: { homePath: "/custom-claude" },
        },
      },
    });
    expect(
      plans
        .filter((plan) => plan.provider === "claude")
        .map((plan) => [plan.provider, plan.root, plan.kind]),
    ).toEqual([
      ["claude", "/home/test/.claude/projects", "transcript"],
      ["claude", "/custom-claude/projects", "transcript"],
    ]);
    expect(
      plans.filter((plan) => plan.provider === "claude").map((plan) => plan.instanceIds),
    ).toEqual([["claudeAgent"], ["claudeAgent"]]);
  }).pipe(
    Effect.provide(NodePath.layerPosix),
    Effect.provideService(HostProcess.Platform, "linux"),
    Effect.provideService(HostProcess.HomeDirectory, "/home/test"),
    Effect.provideService(HostProcess.Environment, {}),
  ),
);

it.effect("uses the same Windows environment overrides as the agent driver", () =>
  Effect.gen(function* () {
    const sources = yield* makeLocalUsageSources("/state");
    const plans = yield* sources({
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [ProviderInstanceId.make("custom")]: {
          driver: ProviderDriverKind.make("codex"),
          config: { homePath: "", setupMode: "existing" },
          environment: [{ name: "codex_home", value: "D:\\custom", sensitive: false }],
        },
      },
    });
    expect(plans.filter((plan) => plan.provider === "codex").map((plan) => plan.root)).toEqual([
      "C:\\default\\sessions",
      "C:\\default\\archived_sessions",
      "D:\\custom\\sessions",
      "D:\\custom\\archived_sessions",
    ]);
  }).pipe(
    Effect.provide(NodePath.layerWin32),
    Effect.provideService(HostProcess.Platform, "win32"),
    Effect.provideService(HostProcess.HomeDirectory, "C:\\Users\\test"),
    Effect.provideService(HostProcess.Environment, { CODEX_HOME: "C:\\default" }),
  ),
);

it.effect("reads terminal Pi history as well as a configured session directory", () =>
  Effect.gen(function* () {
    const sources = yield* makeLocalUsageSources("/state");
    const plans = yield* sources({
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [ProviderInstanceId.make("custom")]: {
          driver: ProviderDriverKind.make("pi"),
          config: { launchArgs: '--session-dir "/custom sessions"' },
        },
      },
    });
    expect(plans.filter((plan) => plan.provider === "pi").map((plan) => plan.root)).toEqual([
      "/home/test/.pi/agent/sessions",
      "/custom sessions",
    ]);
  }).pipe(
    Effect.provide(NodePath.layerPosix),
    Effect.provideService(HostProcess.Platform, "linux"),
    Effect.provideService(HostProcess.HomeDirectory, "/home/test"),
    Effect.provideService(HostProcess.Environment, {}),
  ),
);
