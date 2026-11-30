import type {
  LocalUsageRecord,
  LocalUsageTokens,
  LocalUsageSource,
  LocalUsageScanInput,
} from "@t3tools/contracts";
import { estimateLocalUsage, type RateTable } from "@t3tools/shared/localUsagePricing";
import type { LocalUsageSnapshot } from "./localUsageData.ts";
import { uniqueLocalUsage } from "./localUsageIdentity.ts";
import {
  localUsageRecordInWindow,
  usagePeriodKey,
  enumerateUsagePeriods,
} from "@t3tools/shared/localUsageTime";

export const USAGE_WINDOWS = ["24h", "7d", "30d", "90d", "all"] as const;
export type UsageWindow = (typeof USAGE_WINDOWS)[number];
export type UsageMetric = "tokens" | "cost";
export function usageProviderColors(
  foreground: string,
  muted: string,
): Readonly<Record<string, string>> {
  return {
    codex: foreground,
    claude: "#d97757",
    grok: muted,
    cursor: "#8b8b8b",
    opencode: "#5b9bbd",
    antigravity: "#8c7bd1",
    pi: "#4d9f8a",
    muse: "#0866ff",
  };
}
export const PROVIDER_COLORS = usageProviderColors("currentColor", "#71717a");
const PROVIDER_LABELS: Readonly<Record<string, string>> = {
  codex: "Codex",
  claude: "Claude Code",
  grok: "Grok Build",
  cursor: "Cursor",
  opencode: "OpenCode",
  antigravity: "Antigravity",
  pi: "Pi",
  muse: "Muse Code",
  kiro: "Kiro",
  fx: "fx",
  acp: "ACP",
};
export const usageProviderLabel = (provider: string) => PROVIDER_LABELS[provider] ?? provider;

export function usageWindowRange(window: UsageWindow, until: number) {
  const days = window === "24h" ? 1 : window === "7d" ? 7 : window === "30d" ? 30 : 90;
  return { since: window === "all" ? 0 : Math.max(0, until - days * 86_400_000), until };
}

type MutableTokens = { -readonly [Key in keyof LocalUsageTokens]: LocalUsageTokens[Key] };
export interface UsageTotals extends MutableTokens {
  totalTokens: number;
  costUsd: number;
  unpricedRecords: number;
  uncertainRecords: number;
  undatedRecords: number;
}
export interface UsageBreakdown {
  readonly provider: string;
  readonly totals: UsageTotals;
  readonly models: Map<string, UsageTotals>;
  readonly environments: Map<string, UsageTotals>;
  readonly sources: LocalUsageSource[];
  records: number;
}
export interface UsagePeriod {
  readonly key: string;
  readonly timestampMs: number;
  readonly totals: UsageTotals;
  readonly providers: Map<string, UsageTotals>;
  readonly missing: boolean;
}
const emptyUsageTotals = (): UsageTotals => ({
  uncachedInputTokens: 0,
  cachedInputTokens: 0,
  cacheCreationTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  totalTokens: 0,
  costUsd: 0,
  unpricedRecords: 0,
  uncertainRecords: 0,
  undatedRecords: 0,
});

function add(totals: UsageTotals, record: LocalUsageRecord, cost: number | null) {
  for (const key of Object.keys(record.totals) as (keyof LocalUsageTokens)[])
    totals[key] += record.totals[key];
  totals.totalTokens +=
    record.totals.uncachedInputTokens +
    record.totals.cachedInputTokens +
    record.totals.cacheCreationTokens +
    record.totals.outputTokens;
  totals.costUsd += cost ?? 0;
  if (cost === null) totals.unpricedRecords++;
  if (record.id === null) totals.uncertainRecords++;
  if (record.timestampMs === null) totals.undatedRecords++;
}

function entry<K>(map: Map<K, UsageTotals>, key: K) {
  const totals = map.get(key) ?? emptyUsageTotals();
  map.set(key, totals);
  return totals;
}

function providerBreakdowns(sources: readonly LocalUsageSource[]) {
  const providers = new Map<string, UsageBreakdown>();
  for (const source of sources) {
    const row: UsageBreakdown = providers.get(source.provider) ?? {
      provider: source.provider,
      totals: emptyUsageTotals(),
      models: new Map<string, UsageTotals>(),
      environments: new Map<string, UsageTotals>(),
      sources: [],
      records: 0,
    };
    row.sources.push(source);
    providers.set(source.provider, row);
  }
  return providers;
}

function fillPeriods(
  periods: Map<string, UsagePeriod>,
  range: LocalUsageScanInput,
  window: UsageWindow,
  timeZone: string,
  incomplete: boolean,
) {
  if (!periods.size) return [];
  const since =
    window === "all"
      ? Math.min(...[...periods.values()].map((period) => period.timestampMs))
      : range.since;
  return enumerateUsagePeriods({ since, until: range.until }, timeZone, window === "24h").map(
    (period) =>
      periods.get(period.key) ?? {
        ...period,
        totals: emptyUsageTotals(),
        providers: new Map<string, UsageTotals>(),
        missing: incomplete,
      },
  );
}

function addPeriod(
  periods: Map<string, UsagePeriod>,
  periodKey: (time: number) => string,
  provider: string,
  record: LocalUsageRecord,
  cost: number | null,
) {
  if (record.timestampMs === null) return;
  const key = periodKey(record.timestampMs);
  const period = periods.get(key) ?? {
    key,
    timestampMs: record.timestampMs,
    totals: emptyUsageTotals(),
    providers: new Map<string, UsageTotals>(),
    missing: false,
  };
  periods.set(key, period);
  add(period.totals, record, cost);
  add(entry(period.providers, provider), record, cost);
}

export function summarizeLocalUsage(
  environments: readonly { id: string; snapshot: LocalUsageSnapshot }[],
  prices: RateTable,
  window: UsageWindow,
  timeZone: string,
  range: LocalUsageScanInput,
  incompleteEnvironments = false,
) {
  const unique = uniqueLocalUsage(environments);
  const totals = emptyUsageTotals();
  const providers = providerBreakdowns(unique.sources.map(({ data }) => data.source));
  const periods = new Map<string, UsagePeriod>();
  const periodKey = usagePeriodKey(timeZone, window === "24h");
  let records = 0;
  for (const { record, provider, environmentRecords } of unique.records) {
    if (!localUsageRecordInWindow(record, range)) continue;
    const cost = estimateLocalUsage(prices, record);
    const breakdown = providers.get(provider)!;
    breakdown.records++;
    records++;
    add(totals, record, cost);
    add(breakdown.totals, record, cost);
    add(entry(breakdown.models, record.model), record, cost);
    for (const [id, ownRecord] of environmentRecords)
      if (localUsageRecordInWindow(ownRecord, range))
        add(entry(breakdown.environments, id), ownRecord, estimateLocalUsage(prices, ownRecord));
    addPeriod(periods, periodKey, provider, record, cost);
  }
  const incomplete =
    incompleteEnvironments ||
    unique.incomplete ||
    totals.uncertainRecords > 0 ||
    totals.undatedRecords > 0;
  return {
    totals,
    providers: [...providers.values()].sort((a, b) => b.totals.totalTokens - a.totals.totalTokens),
    periods: fillPeriods(periods, range, window, timeZone, incomplete),
    duplicates: unique.duplicates,
    incomplete,
    records,
  };
}

export function usageProviderAvailable(provider: UsageBreakdown) {
  return provider.records > 0 || provider.sources.some((source) => source.status === "ok");
}

export function formatUsageCost(amount: number, locale: string) {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: amount < 1 ? 4 : 2,
  }).format(amount);
}
