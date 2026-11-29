import type {
  ServerProviderSubscriptionUsage,
  ServerProviderSubscriptionUsageWindow,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

const SESSION_MINS = 5 * 60;
const WEEK_MINS = 7 * 24 * 60;

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function isoFromString(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const parsed = DateTime.make(value.trim());
  if (Option.isNone(parsed) || DateTime.toEpochMillis(parsed.value) <= 0) return undefined;
  return DateTime.formatIso(parsed.value);
}

export function unavailableAntigravityUsage(input: {
  readonly checkedAt: string;
  readonly reason: "unsupported" | "unauthenticated" | "rateLimited" | "probeFailed";
  readonly message: string;
}): ServerProviderSubscriptionUsage {
  return {
    checkedAt: input.checkedAt,
    source: "manual",
    windows: [],
    unavailable: { reason: input.reason, message: input.message },
  };
}

function parseJsonObjectFromStdout(stdout: string): Record<string, unknown> | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Diagnostic prefixes can precede the final JSON object.
  }
  const lines = trimmed.split("\n");
  for (let index = lines.length - 1; index >= 0; index--) {
    const candidate = lines.slice(index).join("\n").trim();
    if (!candidate.startsWith("{")) continue;
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      continue;
    }
  }
  return null;
}

interface RawBucket {
  readonly id?: unknown;
  readonly bucketId?: unknown;
  readonly bucket_id?: unknown;
  readonly window?: unknown;
  readonly displayName?: unknown;
  readonly display_name?: unknown;
  readonly disabled?: unknown;
  readonly remaining_fraction?: unknown;
  readonly remainingFraction?: unknown;
  readonly reset_time?: unknown;
  readonly resetTime?: unknown;
}

interface RawGroup {
  readonly name?: unknown;
  readonly displayName?: unknown;
  readonly display_name?: unknown;
  readonly buckets?: unknown;
}

function readWindowMeta(
  windowKindRaw: unknown,
  bucketDisplayRaw: unknown,
  groupName: string | undefined,
): Pick<ServerProviderSubscriptionUsageWindow, "kind" | "label" | "windowDurationMins"> {
  const windowKind = typeof windowKindRaw === "string" ? windowKindRaw.trim() : "";
  const bucketDisplay =
    typeof bucketDisplayRaw === "string" && bucketDisplayRaw.trim()
      ? bucketDisplayRaw.trim()
      : undefined;
  let kind: ServerProviderSubscriptionUsageWindow["kind"] = "other";
  let suffix = bucketDisplay || "Quota";
  let windowDurationMins: number | undefined;
  if (windowKind === "5h") {
    kind = "session";
    suffix = "5h";
    windowDurationMins = SESSION_MINS;
  } else if (windowKind === "weekly") {
    kind = "weekly";
    suffix = "Weekly";
    windowDurationMins = WEEK_MINS;
  }
  const label = groupName ? `${groupName} · ${suffix}` : suffix;
  return {
    kind,
    label,
    ...(windowDurationMins !== undefined ? { windowDurationMins } : {}),
  };
}

function extractBucketWindow(
  bucket: RawBucket,
  groupName: string | undefined,
  seenIds: Set<string>,
): ServerProviderSubscriptionUsageWindow | undefined {
  if (bucket.disabled === true) return undefined;
  const remaining =
    typeof bucket.remaining_fraction === "number"
      ? bucket.remaining_fraction
      : typeof bucket.remainingFraction === "number"
        ? bucket.remainingFraction
        : undefined;
  if (remaining === undefined || !Number.isFinite(remaining) || remaining < 0 || remaining > 1) {
    return undefined;
  }
  const rawId = [bucket.id, bucket.bucketId, bucket.bucket_id].find(
    (value): value is string => typeof value === "string" && value.trim().length > 0,
  );
  const meta = readWindowMeta(bucket.window, bucket.display_name ?? bucket.displayName, groupName);
  const baseId = rawId?.trim() ?? meta.label.toLowerCase().replace(/[^a-z0-9]+/g, "_");
  if (!baseId || seenIds.has(baseId)) return undefined;
  seenIds.add(baseId);
  const resetsAt = isoFromString(bucket.reset_time ?? bucket.resetTime);
  return {
    id: baseId,
    ...meta,
    usedPercent: clampPercent(Math.round((1 - remaining) * 10_000) / 100),
    ...(resetsAt ? { resetsAt } : {}),
  };
}

/**
 * Parses `agy -p /usage --output-format json` stdout into normalized subscription usage.
 * Guards against slash-command prompt leaks by requiring a structured `command.data` envelope.
 */
export function parseAntigravityUsageOutput(
  stdout: string,
  checkedAt: string,
): ServerProviderSubscriptionUsage {
  const payload = parseJsonObjectFromStdout(stdout);
  const command =
    payload && typeof payload.command === "object" && payload.command !== null
      ? (payload.command as { readonly data?: unknown })
      : undefined;
  const data =
    command?.data && typeof command.data === "object" && command.data !== null
      ? (command.data as { readonly groups?: unknown; readonly buckets?: unknown })
      : undefined;

  if (!data) {
    return unavailableAntigravityUsage({
      checkedAt,
      reason: "probeFailed",
      message: "Antigravity CLI did not return structured /usage data.",
    });
  }

  const groups: ReadonlyArray<RawGroup> = Array.isArray(data.groups)
    ? (data.groups as RawGroup[])
    : Array.isArray(data.buckets)
      ? [{ buckets: data.buckets }]
      : [];
  const seenIds = new Set<string>();
  const windows: ServerProviderSubscriptionUsageWindow[] = [];

  for (const group of groups) {
    if (typeof group !== "object" || group === null || !Array.isArray(group.buckets)) continue;
    const rawName = [group.displayName, group.display_name, group.name].find(
      (value): value is string => typeof value === "string" && value.trim().length > 0,
    );
    const groupName = rawName?.trim();
    for (const bucket of group.buckets) {
      if (typeof bucket !== "object" || bucket === null) continue;
      const window = extractBucketWindow(bucket as RawBucket, groupName, seenIds);
      if (window) windows.push(window);
    }
  }

  return {
    checkedAt,
    source: "manual",
    windows,
  };
}
