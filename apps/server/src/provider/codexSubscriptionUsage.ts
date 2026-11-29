import type {
  CodexSettings,
  ServerProviderSubscriptionUsage,
  ServerProviderSubscriptionUsageExtra,
  ServerProviderSubscriptionUsageWindow,
} from "@t3tools/contracts";
import { providerProbeEnvironment } from "@t3tools/provider-core/server/snapshotProbe";
import type * as CodexSchema from "effect-codex-app-server/schema";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Scope from "effect/Scope";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { resolveCodexLaunchArgs } from "./codexLaunchArgs.ts";
import {
  routesToNativeOpenai,
  stopCodexAfterStartupWork,
  withCodexAppServerClient,
} from "./CodexProvider.ts";
import type { CodexRateLimitSnapshot } from "./codexUsageLimits.ts";

export const CODEX_USAGE_URL = "https://chatgpt.com/codex/settings/usage";

const QUERY_TIMEOUT_MS = 15_000;
const CONFIG_READ_TIMEOUT_MS = 3_000;
const SESSION_MINS = 5 * 60;
const WEEK_MINS = 7 * 24 * 60;

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function isoFromEpochSeconds(value: number | null | undefined): string | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  const parsed = DateTime.make(value * 1_000);
  return Option.isSome(parsed) ? DateTime.formatIso(parsed.value) : undefined;
}

function formatWindowDescriptor(
  mins: number | null | undefined,
  slot: "primary" | "secondary",
  bucketLabel: string | undefined,
): Pick<ServerProviderSubscriptionUsageWindow, "kind" | "label" | "windowDurationMins"> {
  let kind: ServerProviderSubscriptionUsageWindow["kind"] = "other";
  let baseLabel: string;
  let windowDurationMins: number | undefined;

  if (typeof mins === "number" && Number.isFinite(mins) && mins > 0) {
    windowDurationMins = Math.round(mins);
    if (windowDurationMins === SESSION_MINS) {
      kind = "session";
      baseLabel = "Session (5h)";
    } else if (windowDurationMins === WEEK_MINS) {
      kind = "weekly";
      baseLabel = "Weekly";
    } else if (windowDurationMins % (24 * 60) === 0) {
      baseLabel = `${windowDurationMins / (24 * 60)}d`;
    } else if (windowDurationMins % 60 === 0) {
      baseLabel = `${windowDurationMins / 60}h`;
    } else {
      baseLabel = `${windowDurationMins}m`;
    }
  } else {
    baseLabel = slot === "primary" ? "Primary" : "Secondary";
  }

  const label = bucketLabel ? `${bucketLabel} · ${baseLabel}` : baseLabel;
  return {
    kind,
    label,
    ...(windowDurationMins !== undefined ? { windowDurationMins } : {}),
  };
}

function appendBucketWindows(input: {
  readonly windows: ServerProviderSubscriptionUsageWindow[];
  readonly bucketKey: string;
  readonly bucketLabel: string | undefined;
  readonly snapshot: Pick<CodexRateLimitSnapshot, "primary" | "secondary">;
}): void {
  for (const slot of ["primary", "secondary"] as const) {
    const window = input.snapshot[slot];
    if (!window || typeof window.usedPercent !== "number" || !Number.isFinite(window.usedPercent)) {
      continue;
    }
    const descriptor = formatWindowDescriptor(window.windowDurationMins, slot, input.bucketLabel);
    const resetsAt = isoFromEpochSeconds(window.resetsAt);
    input.windows.push({
      id: `${input.bucketKey}:${slot}`,
      ...descriptor,
      usedPercent: clampPercent(window.usedPercent),
      ...(resetsAt ? { resetsAt } : {}),
    });
  }
}

function readCodexCredits(
  credits: CodexSchema.V2GetAccountRateLimitsResponse__CreditsSnapshot | null | undefined,
): ServerProviderSubscriptionUsageExtra | undefined {
  if (!credits) return undefined;
  if (credits.unlimited) {
    return { label: "Credits", detail: "Unlimited" };
  }
  const balance = credits.balance?.trim();
  if (!credits.hasCredits && !balance) return undefined;
  return {
    label: "Credits",
    ...(balance ? { detail: balance } : { detail: "Available" }),
  };
}

function unavailableUsage(input: {
  readonly checkedAt: string;
  readonly reason: "unsupported" | "unauthenticated" | "rateLimited" | "probeFailed";
  readonly message: string;
}): ServerProviderSubscriptionUsage {
  return {
    checkedAt: input.checkedAt,
    source: "manual",
    windows: [],
    externalUrl: CODEX_USAGE_URL,
    unavailable: { reason: input.reason, message: input.message },
  };
}

/** Converts `account/rateLimits/read` into normalized subscription usage (strictly read-only). */
export function codexRateLimitsResponseToSubscriptionUsage(input: {
  readonly response: CodexSchema.V2GetAccountRateLimitsResponse;
  readonly fallbackPlan?: string | null | undefined;
  readonly checkedAt: string;
}): ServerProviderSubscriptionUsage {
  const { response, fallbackPlan, checkedAt } = input;
  const byLimitId = response.rateLimitsByLimitId
    ? Object.entries(response.rateLimitsByLimitId)
    : [];
  const buckets = byLimitId.length > 0 ? byLimitId : ([["codex", response.rateLimits]] as const);

  const windows: ServerProviderSubscriptionUsageWindow[] = [];
  for (const [entryKey, bucket] of buckets) {
    const bucketKey = bucket.limitId?.trim() || entryKey;
    const bucketLabel = bucketKey === "codex" ? undefined : bucket.limitName?.trim() || bucketKey;
    appendBucketWindows({
      windows,
      bucketKey,
      bucketLabel,
      snapshot: bucket,
    });
  }

  const plan = response.rateLimits.planType?.trim() || fallbackPlan?.trim() || undefined;
  const extra = readCodexCredits(response.rateLimits.credits);

  return {
    checkedAt,
    source: "manual",
    ...(plan ? { plan } : {}),
    windows,
    ...(extra ? { extra } : {}),
    externalUrl: CODEX_USAGE_URL,
  };
}

/** Converts passive `account/rateLimits/updated` session notifications into usage updates. */
export function codexRateLimitSnapshotToSubscriptionUsage(
  snapshot: CodexRateLimitSnapshot,
  checkedAt: string,
): ServerProviderSubscriptionUsage | undefined {
  const bucketKey = snapshot.limitId?.trim() || "codex";
  const windows: ServerProviderSubscriptionUsageWindow[] = [];
  appendBucketWindows({
    windows,
    bucketKey,
    bucketLabel: bucketKey === "codex" ? undefined : bucketKey,
    snapshot,
  });
  if (windows.length === 0) return undefined;
  const plan = snapshot.planType?.trim() || undefined;
  return {
    checkedAt,
    source: "session",
    ...(plan ? { plan } : {}),
    windows,
    externalUrl: CODEX_USAGE_URL,
  };
}

function classifyCodexUsageError(
  error: unknown,
  checkedAt: string,
): ServerProviderSubscriptionUsage {
  if (Cause.isTimeoutError(error)) {
    return unavailableUsage({
      checkedAt,
      reason: "probeFailed",
      message: "Codex app-server timed out while reading subscription limits.",
    });
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/429|rate[_ ]?limit|too many requests/i.test(message)) {
    return unavailableUsage({
      checkedAt,
      reason: "rateLimited",
      message: "Codex usage check was rate-limited. Wait before checking again.",
    });
  }
  if (/not supported|unsupported|apiKey|requires.*auth/i.test(message)) {
    return unavailableUsage({
      checkedAt,
      reason: "unsupported",
      message: "Subscription limits are unavailable for this Codex configuration.",
    });
  }
  return unavailableUsage({
    checkedAt,
    reason: "probeFailed",
    message: "Could not read Codex subscription limits.",
  });
}

const fetchCodexRateLimits = Effect.fn("codexUsage.fetchRateLimits")(function* (input: {
  readonly codexSettings: CodexSettings;
  readonly resolvedEnv: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly checkedAt: string;
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const processScope = yield* Scope.make();
  let pid: number | undefined;
  yield* Effect.addFinalizer(() =>
    pid === undefined
      ? Scope.close(processScope, Exit.void)
      : stopCodexAfterStartupWork(pid, processScope).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.forkDetach,
          Effect.asVoid,
        ),
  );
  const opened = yield* withCodexAppServerClient({
    binaryPath: input.codexSettings.binaryPath,
    homePath: input.codexSettings.homePath,
    launchArgs: resolveCodexLaunchArgs(input.codexSettings.launchArgs, input.resolvedEnv),
    cwd: input.cwd,
    environment: input.resolvedEnv,
  }).pipe(Scope.provide(processScope));
  pid = opened.pid;
  const { client } = opened;

  const [accountResponse, configResponse] = yield* Effect.all(
    [
      client.request("account/read", {}),
      client.request("config/read", { includeLayers: false }).pipe(
        Effect.timeoutOption(Duration.millis(CONFIG_READ_TIMEOUT_MS)),
        Effect.map(Option.getOrUndefined),
        Effect.catch(() => Effect.undefined),
      ),
    ],
    { concurrency: "unbounded" },
  );

  if (!accountResponse.account && accountResponse.requiresOpenaiAuth) {
    return unavailableUsage({
      checkedAt: input.checkedAt,
      reason: "unauthenticated",
      message: "Sign in to Codex CLI (`codex login`) before checking usage.",
    });
  }
  if (accountResponse.account?.type === "apiKey") {
    return unavailableUsage({
      checkedAt: input.checkedAt,
      reason: "unsupported",
      message: "Subscription limits only apply to ChatGPT-authenticated Codex CLI accounts.",
    });
  }
  if (configResponse?.config === undefined) {
    return unavailableUsage({
      checkedAt: input.checkedAt,
      reason: "probeFailed",
      message: "Could not verify Codex endpoint configuration before checking usage.",
    });
  }
  if (!routesToNativeOpenai(configResponse.config)) {
    return unavailableUsage({
      checkedAt: input.checkedAt,
      reason: "unsupported",
      message: "Subscription limits only apply to ChatGPT-authenticated Codex CLI accounts.",
    });
  }

  const rateLimitsResponse = yield* client.request("account/rateLimits/read", null);
  const fallbackPlan =
    accountResponse.account?.type === "chatgpt" ? accountResponse.account.planType : undefined;
  return codexRateLimitsResponseToSubscriptionUsage({
    response: rateLimitsResponse,
    fallbackPlan,
    checkedAt: input.checkedAt,
  });
});

/**
 * Queries standard local Codex CLI subscription limits via `codex app-server`'s read-only
 * `account/rateLimits/read` RPC. Never calls `turn/start` or `account/rateLimitResetCredit/consume`.
 */
export const queryCodexSubscriptionUsage = Effect.fn("queryCodexSubscriptionUsage")(
  function* (input: {
    readonly codexSettings: CodexSettings;
    readonly environment?: NodeJS.ProcessEnv;
    readonly cwd: string;
  }): Effect.fn.Return<
    ServerProviderSubscriptionUsage,
    never,
    ChildProcessSpawner.ChildProcessSpawner
  > {
    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    const { codexSettings, environment, cwd } = input;
    if (!codexSettings.enabled) {
      return unavailableUsage({
        checkedAt,
        reason: "unsupported",
        message: "Codex is disabled in AgentVela settings.",
      });
    }

    const resolvedEnv = providerProbeEnvironment(environment ?? process.env);
    const result = yield* fetchCodexRateLimits({
      codexSettings,
      resolvedEnv,
      cwd,
      checkedAt,
    }).pipe(Effect.scoped, Effect.timeout(QUERY_TIMEOUT_MS), Effect.result);

    return Result.isSuccess(result)
      ? result.success
      : classifyCodexUsageError(result.failure, checkedAt);
  },
);
