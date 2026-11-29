import type {
  ServerProvider,
  ServerProviderSubscriptionUsage,
  ServerProviderSubscriptionUsageWindow,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

const EXTERNAL_HTTP_URL_PATTERN = /^https?:\/\/./i;
const SIX_DAYS_MS = 6 * 24 * 60 * 60 * 1_000;

export type SubscriptionUsageTone = "error" | "warning" | null;

export function canQueryProviderSubscriptionUsage(
  provider: Pick<ServerProvider, "enabled" | "supportsSubscriptionUsageQuery">,
): boolean {
  return Boolean(provider.enabled && provider.supportsSubscriptionUsageQuery);
}

export function subscriptionUsageCooldownRemainingSeconds(
  usage: Pick<ServerProviderSubscriptionUsage, "cooldownUntil"> | undefined,
  nowMs: number,
): number {
  const untilRaw = usage?.cooldownUntil;
  if (!untilRaw) return 0;
  const parsed = DateTime.make(untilRaw);
  if (Option.isNone(parsed)) return 0;
  const untilMs = DateTime.toEpochMillis(parsed.value);
  if (untilMs <= nowMs) return 0;
  return Math.max(0, Math.ceil((untilMs - nowMs) / 1_000));
}

export function subscribeSubscriptionUsageCooldown(
  cooldownUntil: string | undefined,
  clock: {
    readonly subscribe: (listener: () => void) => () => void;
    readonly getSnapshot: () => number;
  },
  listener: () => void,
): () => void {
  if (
    cooldownUntil === undefined ||
    subscriptionUsageCooldownRemainingSeconds({ cooldownUntil }, clock.getSnapshot()) <= 0
  ) {
    return () => {};
  }
  let active = true;
  let unsubscribe = () => {};
  unsubscribe = clock.subscribe(() => {
    listener();
    if (
      active &&
      subscriptionUsageCooldownRemainingSeconds({ cooldownUntil }, clock.getSnapshot()) <= 0
    ) {
      active = false;
      unsubscribe();
    }
  });
  return () => {
    if (!active) return;
    active = false;
    unsubscribe();
  };
}

export function formatSubscriptionUsagePercent(usedPercent: number): number {
  if (!Number.isFinite(usedPercent)) return 0;
  const clamped = Math.max(0, Math.min(100, usedPercent));
  if (clamped >= 100) return 100;
  return Math.min(99, Math.round(clamped));
}

export function subscriptionUsageTone(
  usedPercent: number,
  status?: ServerProviderSubscriptionUsageWindow["status"],
): SubscriptionUsageTone {
  if (status === "critical") return "error";
  if (status === "warning") return "warning";
  if (usedPercent >= 90) return "error";
  if (usedPercent >= 80) return "warning";
  return null;
}

export function resolveExternalUsageUrl(
  usage: Pick<ServerProviderSubscriptionUsage, "externalUrl"> | undefined,
): string | null {
  const trimmed = usage?.externalUrl?.trim();
  if (!trimmed || !EXTERNAL_HTTP_URL_PATTERN.test(trimmed)) return null;
  return trimmed;
}

function isSameLocalCalendarDay(leftMs: number, rightMs: number): boolean {
  const zone = DateTime.zoneMakeLocal();
  const left = DateTime.toParts(DateTime.setZone(DateTime.makeUnsafe(leftMs), zone));
  const right = DateTime.toParts(DateTime.setZone(DateTime.makeUnsafe(rightMs), zone));
  return left.year === right.year && left.month === right.month && left.day === right.day;
}

export function formatSubscriptionUsageResetTime(
  resetsAt: string,
  locale: string | undefined,
  nowMs = DateTime.toEpochMillis(DateTime.nowUnsafe()),
): string | null {
  const parsed = DateTime.make(resetsAt);
  if (Option.isNone(parsed)) return null;
  const resetMs = DateTime.toEpochMillis(parsed.value);
  if (resetMs <= 0) return null;
  try {
    if (isSameLocalCalendarDay(resetMs, nowMs)) {
      return new Intl.DateTimeFormat(locale, {
        hour: "numeric",
        minute: "2-digit",
      }).format(resetMs);
    }
    if (resetMs > nowMs && resetMs - nowMs < SIX_DAYS_MS) {
      return new Intl.DateTimeFormat(locale, {
        weekday: "short",
        hour: "numeric",
        minute: "2-digit",
      }).format(resetMs);
    }
    return new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(resetMs);
  } catch {
    return null;
  }
}
