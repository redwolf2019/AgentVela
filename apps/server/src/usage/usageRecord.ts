import type { LocalUsageTokens } from "@t3tools/contracts";
import type * as Schema from "effect/Schema";

export interface UsageRecord {
  readonly provider: string;
  readonly timestampMs: number | null;
  readonly model: string;
  readonly rateModel?: string;
  readonly sessionId: string;
  readonly totals: LocalUsageTokens;
  readonly cacheCreation1hTokens?: number;
  readonly speed: "standard" | "fast" | "ultrafast";
  readonly modelCalls?: number;
  readonly dedupeKey: string | null;
  readonly aliases?: readonly string[];
  readonly duplicationUncertain?: boolean;
}

export type UsageSpeed = UsageRecord["speed"];

export type SelectedFields = { readonly [key: string]: true | SelectedFields };

export interface TranscriptUsageFormat<State> {
  readonly selectFields: SelectedFields;
  readonly usageMarkers: readonly [string, ...string[]];
  parseLine(line: string, state: State): readonly UsageRecord[];
  parseProjected(projected: unknown, state: State): readonly UsageRecord[];
  readMalformedRecords?(state: State): readonly number[];
  finish?(state: State): readonly UsageRecord[];
  readonly state?: { readonly initial: () => State; readonly schema: Schema.Codec<State, unknown> };
}

export function tokenCount(value: unknown): number {
  if (value === undefined || value === null) return 0;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error("Invalid local usage counter");
  return value;
}

export function parseTimestampMs(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function totalTokens(totals: LocalUsageTokens): number {
  return (
    totals.uncachedInputTokens +
    totals.cachedInputTokens +
    totals.cacheCreationTokens +
    totals.outputTokens
  );
}
