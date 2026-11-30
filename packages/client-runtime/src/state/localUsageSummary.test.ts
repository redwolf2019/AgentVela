import { expect, it } from "vite-plus/test";
import type { LocalUsageRecord, LocalUsageSource } from "@t3tools/contracts";
import { parseRateTable } from "@t3tools/shared/localUsagePricing";
import { summarizeLocalUsage, usageProviderAvailable } from "./localUsageSummary.ts";
import type { LocalUsageSnapshot } from "./localUsageData.ts";

const prices = parseRateTable({
  model: {
    input_cost_per_token: 1,
    output_cost_per_token: 2,
    cache_read_input_token_cost: 0.1,
    cache_creation_input_token_cost: 3,
  },
});
const range = {
  since: Date.parse("2026-10-31T00:00:00Z"),
  until: Date.parse("2026-11-03T23:00:00Z"),
};
const record = (
  id: string | null,
  timestampMs: number | null = Date.parse("2026-11-01T12:00:00Z"),
): LocalUsageRecord => ({
  id,
  timestampMs,
  model: "model",
  speed: "standard",
  totals: {
    uncachedInputTokens: 10,
    cachedInputTokens: 2,
    cacheCreationTokens: 1,
    outputTokens: 5,
    reasoningTokens: 3,
  },
});
const source = (id: string, status: LocalUsageSource["status"] = "ok"): LocalUsageSource => ({
  id,
  provider: "codex",
  instanceIds: ["codex"],
  status,
  unreadableFiles: 0,
  malformedRecords: 0,
  uncertainRecords: 0,
});
const environment = (
  id: string,
  rows: readonly LocalUsageRecord[],
  sourceId = id,
  status: LocalUsageSource["status"] = "ok",
) => ({
  id,
  snapshot: {
    readAt: range.until,
    sources: [{ source: source(sourceId, status), records: rows }],
  } satisfies LocalUsageSnapshot,
});

it("deduplicates copied requests and transitive native aliases across environments", () => {
  const a = { ...record("response-a"), aliases: ["message"] };
  const b = { ...record("response-b"), aliases: ["provider-request"] };
  const bridge = { ...record("response-a"), aliases: ["provider-request"] };
  const result = summarizeLocalUsage(
    [environment("one", [a]), environment("two", [b, bridge, record("unique")])],
    prices,
    "7d",
    "UTC",
    range,
  );
  expect(result.records).toBe(2);
  expect(result.duplicates).toBe(2);
  expect(result.totals.totalTokens).toBe(36);
  expect(result.totals.costUsd).toBe(46.4);
  expect(result.providers[0]?.environments.get("one")?.totalTokens).toBe(18);
  expect(result.providers[0]?.environments.get("two")?.totalTokens).toBe(36);
});

it("keeps unidentified records and marks totals uncertain instead of guessing duplicates", () => {
  const result = summarizeLocalUsage(
    [environment("one", [record(null)]), environment("two", [record(null)])],
    prices,
    "7d",
    "UTC",
    range,
  );
  expect(result.totals.totalTokens).toBe(36);
  expect(result.totals.uncertainRecords).toBe(2);
  expect(result.incomplete).toBe(true);
});

it("uses the latest scan of a shared directory and preserves unavailable agent rows", () => {
  const old = environment("one", [record("old")], "same");
  const fresh = environment("two", [], "same");
  fresh.snapshot.readAt += 1;
  const unsupported = environment("three", [], "unsupported", "unsupported");
  const result = summarizeLocalUsage([old, fresh, unsupported], prices, "7d", "UTC", range);
  expect(result.totals.totalTokens).toBe(0);
  expect(result.duplicates).toBe(1);
  expect(result.providers).toHaveLength(1);
  expect(result.providers[0]?.sources).toHaveLength(2);
  expect(usageProviderAvailable(result.providers[0]!)).toBe(true);
  expect(result.incomplete).toBe(true);
});

it("uses the viewing timezone and keeps repeated DST hours separate", () => {
  const rows = [
    record("first", Date.parse("2026-11-01T05:30:00Z")),
    record("second", Date.parse("2026-11-01T06:30:00Z")),
  ];
  const hourly = summarizeLocalUsage(
    [environment("one", rows)],
    prices,
    "24h",
    "America/New_York",
    { since: Date.parse("2026-11-01T05:00:00Z"), until: Date.parse("2026-11-01T07:00:00Z") },
  );
  expect(
    hourly.periods.filter((period) => period.totals.totalTokens > 0).map((period) => period.key),
  ).toEqual(["2026-11-01 01:00 GMT-4", "2026-11-01 01:00 GMT-5"]);
  const daily = summarizeLocalUsage(
    [environment("one", [record("night", Date.parse("2026-11-01T00:30:00Z"))])],
    prices,
    "7d",
    "America/Los_Angeles",
    range,
  );
  expect(daily.periods.find((period) => period.totals.totalTokens > 0)?.key).toBe("2026-10-31");
});

it("retains undated records only in All and never places them on an invented day", () => {
  const environments = [environment("one", [record("undated", null)])];
  const all = summarizeLocalUsage(environments, prices, "all", "UTC", { ...range, since: 0 });
  expect(all.totals.totalTokens).toBe(18);
  expect(all.totals.undatedRecords).toBe(1);
  expect(all.periods).toEqual([]);
  expect(summarizeLocalUsage(environments, prices, "7d", "UTC", range).totals.totalTokens).toBe(0);
});

it("shows calendar gaps as unknown when coverage is incomplete", () => {
  const result = summarizeLocalUsage(
    [environment("one", [record("one")], "source", "partial")],
    prices,
    "7d",
    "UTC",
    range,
  );
  expect(result.periods.map((period) => period.key)).toEqual([
    "2026-10-31",
    "2026-11-01",
    "2026-11-02",
    "2026-11-03",
  ]);
  expect(result.periods[0]?.missing).toBe(true);
  expect(result.periods[1]?.missing).toBe(false);
});

it("does not turn missing environment coverage into confirmed zero days", () => {
  const result = summarizeLocalUsage(
    [environment("one", [record("r")])],
    prices,
    "7d",
    "UTC",
    range,
    true,
  );
  expect(result.periods.find((period) => period.key === "2026-11-02")?.missing).toBe(true);
});

it("keeps each environment's own partial counts while deduplicating the combined total", () => {
  const partial = {
    ...record("same"),
    totals: { ...record("same").totals, outputTokens: 2, reasoningTokens: 2 },
  };
  const result = summarizeLocalUsage(
    [environment("one", [partial]), environment("two", [record("same")])],
    prices,
    "7d",
    "UTC",
    range,
  );
  expect(result.totals.totalTokens).toBe(18);
  expect(result.providers[0]?.environments.get("one")?.totalTokens).toBe(15);
  expect(result.providers[0]?.environments.get("two")?.totalTokens).toBe(18);
});
