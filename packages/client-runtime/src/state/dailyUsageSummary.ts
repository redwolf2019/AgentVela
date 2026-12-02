import type { DailyUsage } from "@t3tools/contracts";
import {
  usageTotalsEntry,
  emptyUsageTotals,
  type UsageBreakdown,
  type UsagePeriod,
  type UsageTotals,
} from "./localUsageSummary.ts";

type Agent = DailyUsage["agents"][number];
type Model = Agent["modelBreakdowns"][number];
type Report = { readonly id: string; readonly days: readonly DailyUsage[] };

function addDetails(totals: UsageTotals, row: Agent | Model, unpriced: number) {
  totals.uncachedInputTokens += row.inputTokens;
  totals.cachedInputTokens += row.cacheReadTokens;
  totals.cacheCreationTokens += row.cacheCreationTokens;
  totals.outputTokens += row.outputTokens;
  totals.totalTokens +=
    "totalTokens" in row
      ? row.totalTokens
      : row.inputTokens + row.cacheReadTokens + row.cacheCreationTokens + row.outputTokens;
  totals.costUsd += ("totalTokens" in row ? row.totalCost : row.cost) ?? 0;
  totals.unpricedRecords += unpriced;
}

function addAgent(
  providers: Map<string, UsageBreakdown>,
  period: UsagePeriod,
  row: Agent,
  id: string,
) {
  const breakdown = providers.get(row.agent) ?? {
    provider: row.agent,
    models: new Map<string, UsageTotals>(),
    environments: new Map<string, UsageTotals>(),
    totals: emptyUsageTotals(),
    sources: [],
    records: 0,
  };
  providers.set(row.agent, breakdown);
  breakdown.records++;
  let unpriced = 0;
  for (const model of row.modelBreakdowns) {
    const missing = Number(model.missingPricing === true || model.cost === undefined);
    addDetails(usageTotalsEntry(breakdown.models, model.modelName), model, missing);
    unpriced += missing;
  }
  if (row.totalCost === undefined && !unpriced) unpriced = 1;
  addDetails(breakdown.totals, row, unpriced);
  addDetails(usageTotalsEntry(breakdown.environments, id), row, unpriced);
  addDetails(usageTotalsEntry(period.providers, row.agent), row, unpriced);
  return unpriced;
}

export function summarizeDailyUsage(reports: readonly Report[], window: 1 | 7 | 30) {
  const totals = emptyUsageTotals();
  const providers = new Map<string, UsageBreakdown>();
  const periods = new Map<string, UsagePeriod>();
  for (const { id, days } of reports) {
    for (const day of days.slice(-window)) {
      const period = periods.get(day.period) ?? {
        key: day.period,
        timestampMs: Date.parse(day.period),
        totals: emptyUsageTotals(),
        providers: new Map<string, UsageTotals>(),
        missing: false,
      };
      periods.set(day.period, period);
      totals.totalTokens += day.totalTokens;
      totals.costUsd += day.totalCost ?? 0;
      period.totals.totalTokens += day.totalTokens;
      period.totals.costUsd += day.totalCost ?? 0;
      const unpriced = day.agents.reduce(
        (sum, agent) => sum + addAgent(providers, period, agent, id),
        0,
      );
      const missing = unpriced || Number(day.totalCost === undefined);
      period.totals.unpricedRecords += missing;
      totals.unpricedRecords += missing;
    }
  }
  return {
    totals,
    periods: [...periods.values()].sort((a, b) => a.key.localeCompare(b.key)),
    providers: [...providers.values()].sort((a, b) => b.totals.totalTokens - a.totals.totalTokens),
  };
}
