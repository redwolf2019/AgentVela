import { expect, it } from "vite-plus/test";
import type { LocalUsageRecord } from "@t3tools/contracts";
import { parseRateTable, estimateLocalUsage } from "./localUsagePricing.ts";

const record: LocalUsageRecord = {
  id: "id",
  timestampMs: 0,
  model: "test-model",
  speed: "standard",
  totals: {
    uncachedInputTokens: 10,
    cachedInputTokens: 20,
    cacheCreationTokens: 30,
    outputTokens: 40,
    reasoningTokens: 5,
  },
};

it("prices disjoint token channels and never charges reasoning a second time", () => {
  const rates = parseRateTable({
    "test-model": {
      input_cost_per_token: 1,
      output_cost_per_token: 2,
      cache_read_input_token_cost: 0.1,
      cache_creation_input_token_cost: 3,
    },
  });
  expect(estimateLocalUsage(rates, record)).toBe(182);
  expect(estimateLocalUsage(rates, { ...record, model: "unknown" })).toBeNull();
});

it("keeps missing cache or speed prices unpriced instead of assuming zero or standard prices", () => {
  const rates = parseRateTable({
    "test-model": { input_cost_per_token: 1, output_cost_per_token: 2 },
  });
  expect(estimateLocalUsage(rates, record)).toBeNull();
  const plain = {
    ...record,
    totals: { ...record.totals, cachedInputTokens: 0, cacheCreationTokens: 0 },
  };
  expect(estimateLocalUsage(rates, plain)).toBe(90);
  expect(estimateLocalUsage(rates, { ...plain, speed: "fast" })).toBeNull();
});

it("uses explicit long-context and priority prices and refuses ambiguous reseller aliases", () => {
  const rates = parseRateTable({
    "openai/test-model": {
      input_cost_per_token: 1,
      output_cost_per_token: 2,
      input_cost_per_token_above_200k_tokens: 3,
      output_cost_per_token_above_200k_tokens: 4,
    },
    "vendor-a/ambiguous": { input_cost_per_token: 1, output_cost_per_token: 2 },
    "vendor-b/ambiguous": { input_cost_per_token: 3, output_cost_per_token: 4 },
  });
  const long = {
    ...record,
    totals: {
      ...record.totals,
      uncachedInputTokens: 200_001,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
    },
  };
  expect(estimateLocalUsage(rates, long)).toBe(600_163);
  expect(estimateLocalUsage(rates, { ...long, model: "ambiguous" })).toBeNull();
});

it("does not price long-context priority requests at the short-context priority rate", () => {
  const rates = parseRateTable({
    "test-model": {
      input_cost_per_token: 1,
      output_cost_per_token: 2,
      input_cost_per_token_priority: 2,
      output_cost_per_token_priority: 4,
      input_cost_per_token_above_200k_tokens: 3,
      output_cost_per_token_above_200k_tokens: 6,
    },
  });
  const long = {
    ...record,
    speed: "fast" as const,
    totals: {
      ...record.totals,
      uncachedInputTokens: 200_001,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
    },
  };
  expect(estimateLocalUsage(rates, long)).toBeNull();
});

it("does not infer individual context tiers from an aggregate call count", () => {
  const rates = parseRateTable({
    "test-model": {
      input_cost_per_token: 1,
      output_cost_per_token: 2,
      input_cost_per_token_above_200k_tokens: 3,
      output_cost_per_token_above_200k_tokens: 4,
    },
  });
  const combined = {
    ...record,
    modelCalls: 2,
    totals: {
      ...record.totals,
      uncachedInputTokens: 400_000,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
    },
  };
  expect(estimateLocalUsage(rates, combined)).toBeNull();
  expect(
    estimateLocalUsage(rates, {
      ...combined,
      totals: { ...combined.totals, uncachedInputTokens: 10 },
    }),
  ).toBe(90);
});
