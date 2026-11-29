import {
  type ServerProviderAuth,
  type ServerProviderSubscriptionUsage,
  type ServerProviderSubscriptionUsageWindow,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

const MANUAL_USAGE_COOLDOWN_MS = 60_000;
const ERROR_USAGE_BASE_BACKOFF_MS = 30_000;
const RATE_LIMIT_USAGE_BASE_BACKOFF_MS = 60_000;
const MAX_USAGE_BACKOFF_MS = 300_000;
const UNSUPPORTED_USAGE_COOLDOWN_MS = 10_000;

const ACCOUNT_IDENTITY_FIELDS = ["email", "profileId", "workspaceId", "endpoint", "type"] as const;

export function isoFromMs(ms: number): string {
  const parsed = DateTime.make(ms);
  return DateTime.formatIso(Option.isSome(parsed) ? parsed.value : DateTime.makeUnsafe(0));
}

export function hasAccountIdentityChanged(
  previous: ServerProviderAuth | undefined,
  next: ServerProviderAuth,
): boolean {
  if (!previous) return false;
  return ACCOUNT_IDENTITY_FIELDS.some(
    (field) =>
      previous[field] !== undefined && next[field] !== undefined && previous[field] !== next[field],
  );
}

function mergeWindowsById(
  existing: ReadonlyArray<ServerProviderSubscriptionUsageWindow>,
  incoming: ReadonlyArray<ServerProviderSubscriptionUsageWindow>,
): ReadonlyArray<ServerProviderSubscriptionUsageWindow> {
  const byId = new Map(incoming.map((window) => [window.id, window] as const));
  const merged = existing.map((window) => byId.get(window.id) ?? window);
  const seen = new Set(existing.map((window) => window.id));
  for (const window of incoming) {
    if (!seen.has(window.id)) merged.push(window);
  }
  return merged;
}

/** Merges zero-cost passive session rate-limit events without resetting cooldown timers. */
export function mergePassiveSubscriptionUsage(
  existing: ServerProviderSubscriptionUsage | undefined,
  passive: ServerProviderSubscriptionUsage,
): ServerProviderSubscriptionUsage {
  const plan = passive.plan ?? existing?.plan;
  const externalUrl = passive.externalUrl ?? existing?.externalUrl;
  const extra = existing?.extra;
  const cooldownUntil = existing?.cooldownUntil;
  return {
    checkedAt: passive.checkedAt,
    source: "session",
    ...(plan ? { plan } : {}),
    windows: mergeWindowsById(existing?.windows ?? [], passive.windows),
    ...(extra ? { extra } : {}),
    ...(cooldownUntil ? { cooldownUntil } : {}),
    ...(externalUrl ? { externalUrl } : {}),
  };
}

/** Merges an explicit manual check while retaining previous windows across transient failures. */
export function mergeManualSubscriptionUsageResult(
  existing: ServerProviderSubscriptionUsage | undefined,
  next: ServerProviderSubscriptionUsage,
  cooldownUntil: string,
): ServerProviderSubscriptionUsage {
  const reason = next.unavailable?.reason;
  if (reason === "probeFailed" || reason === "rateLimited") {
    const plan = next.plan ?? existing?.plan;
    const extra = next.extra ?? existing?.extra;
    const externalUrl = next.externalUrl ?? existing?.externalUrl;
    return {
      checkedAt: next.checkedAt,
      source: "manual",
      ...(plan ? { plan } : {}),
      windows: existing?.windows ?? [],
      ...(extra ? { extra } : {}),
      cooldownUntil,
      ...(externalUrl ? { externalUrl } : {}),
      unavailable: next.unavailable!,
    };
  }
  if (reason === "unauthenticated" || reason === "unsupported") {
    return {
      checkedAt: next.checkedAt,
      source: "manual",
      windows: [],
      cooldownUntil,
      ...(next.externalUrl ? { externalUrl: next.externalUrl } : {}),
      unavailable: next.unavailable!,
    };
  }
  return {
    ...next,
    cooldownUntil,
  };
}

export function computeUsageCooldown(
  result: ServerProviderSubscriptionUsage,
  previousStreak: number,
): { readonly cooldownMs: number; readonly failureStreak: number } {
  const reason = result.unavailable?.reason;
  if (!reason) {
    return { cooldownMs: MANUAL_USAGE_COOLDOWN_MS, failureStreak: 0 };
  }
  if (reason === "rateLimited") {
    const failureStreak = previousStreak + 1;
    return {
      cooldownMs: Math.min(
        MAX_USAGE_BACKOFF_MS,
        RATE_LIMIT_USAGE_BASE_BACKOFF_MS * 2 ** (failureStreak - 1),
      ),
      failureStreak,
    };
  }
  if (reason === "probeFailed") {
    const failureStreak = previousStreak + 1;
    return {
      cooldownMs: Math.min(
        MAX_USAGE_BACKOFF_MS,
        ERROR_USAGE_BASE_BACKOFF_MS * 2 ** (failureStreak - 1),
      ),
      failureStreak,
    };
  }
  return { cooldownMs: UNSUPPORTED_USAGE_COOLDOWN_MS, failureStreak: 0 };
}
