import { expect, it } from "vite-plus/test";
import { summarizeDailyUsage } from "./dailyUsageSummary.ts";

const days = Array.from({ length: 30 }, (_, index) => ({
  period: `2026-11-${String(index + 1).padStart(2, "0")}`,
  totalCost: 1,
  totalTokens: 17,
  agents: [],
}));
const reports = ["mac", "linux-1", "linux-2", "linux-3"].map((id) => ({ id, days }));

it("adds every selected host's authoritative totals over its last 1, 7 or 30 calendar dates", () => {
  for (const window of [1, 7, 30] as const) {
    const result = summarizeDailyUsage(reports, window);
    expect(result.totals.totalTokens).toBe(4 * window * 17);
    expect(result.totals.costUsd).toBe(4 * window);
    expect(result.periods).toHaveLength(window);
    expect(result.periods.at(-1)?.totals.totalTokens).toBe(68);
  }
});

it("keeps unclassified tokens in authoritative totals and accepts an unpriced report", () => {
  const model = {
    modelName: "custom",
    inputTokens: 10,
    cacheReadTokens: 5,
    cacheCreationTokens: 1,
    outputTokens: 4,
  };
  const agent = { ...model, agent: "codex", modelBreakdowns: [model], totalTokens: 27 };
  const day = { period: "2026-11-30", agents: [agent], totalTokens: 27 };
  const { totals, providers, periods } = summarizeDailyUsage([{ id: "mac", days: [day] }], 1);
  expect(totals).toMatchObject({ totalTokens: 27, costUsd: 0, unpricedRecords: 1 });
  expect(providers[0]?.environments.get("mac")?.totalTokens).toBe(27);
  expect(providers[0]?.models.get("custom")?.totalTokens).toBe(20);
  expect(periods[0]?.providers.get("codex")?.unpricedRecords).toBe(1);
});
