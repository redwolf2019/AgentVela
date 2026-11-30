import { codexUsageFormat } from "./codexUsage.ts";
import { initialCodexScanState } from "./codexState.ts";
import { expect, it } from "@effect/vitest";
import { claudeUsageFormat } from "./claudeUsage.ts";
import { grokUsageFormat } from "./grokUsage.ts";
import { piUsageFormat } from "./piUsage.ts";

it("keeps usage with missing or empty identities as uncertain", () => {
  const records = claudeUsageFormat.parseProjected(
    {
      type: "assistant",
      requestId: "",
      timestamp: "2026-11-01T12:00:00Z",
      message: { id: "", model: "claude-sonnet-4", usage: { input_tokens: 2, output_tokens: 3 } },
    },
    undefined,
  );
  expect(records[0]?.dedupeKey).toBeNull();
  for (const id of [undefined, ""]) {
    const rows = piUsageFormat.parseProjected(
      {
        type: "usage",
        id,
        timestamp: "2026-11-01T12:00:00Z",
        provider: "openai",
        model: "gpt-5",
        usage: { input: 2, output: 3 },
      },
      { sessionId: "s" },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.dedupeKey).toBeNull();
  }
});
it("keeps Claude content block identities and accounts for advisor requests separately", () => {
  const record = {
    type: "assistant",
    sessionId: "s",
    requestId: "req",
    timestamp: "2026-11-01T12:00:00Z",
    message: {
      id: "msg",
      model: "claude-sonnet-4",
      usage: {
        input_tokens: 10,
        cache_read_input_tokens: 20,
        cache_creation_input_tokens: 30,
        output_tokens: 40,
        iterations: [
          { type: "advisor_message", model: "claude-opus-4", input_tokens: 5, output_tokens: 2 },
        ],
      },
    },
  };
  const records = claudeUsageFormat.parseProjected(record, undefined);
  expect(records.map((row) => [row.model, row.dedupeKey, row.totals.uncachedInputTokens])).toEqual([
    ["claude-sonnet-4", JSON.stringify(["msg", "req"]), 10],
    ["claude-opus-4", `${JSON.stringify(["msg", "req"])}:advisor:0`, 5],
  ]);
  expect(
    claudeUsageFormat.parseProjected(
      { ...record, message: { ...record.message, model: "<synthetic>" } },
      undefined,
    ),
  ).toEqual([]);
});

it("normalizes Grok inclusive input counts and attributes each model only once", () => {
  const usage = {
    inputTokens: 100,
    cachedReadTokens: 30,
    cacheCreationTokens: 10,
    outputTokens: 20,
    reasoningTokens: 5,
  };
  const [record] = grokUsageFormat.parseProjected(
    {
      timestamp: 1793534400,
      params: {
        sessionId: "s",
        update: {
          sessionUpdate: "turn_completed",
          prompt_id: "p",
          usage: { ...usage, modelUsage: { "grok-4": usage } },
        },
      },
    },
    undefined,
  );
  expect(record?.totals).toEqual({
    uncachedInputTokens: 60,
    cachedInputTokens: 30,
    cacheCreationTokens: 10,
    outputTokens: 20,
    reasoningTokens: 5,
  });
  expect(record?.model).toBe("grok-4");
  expect(record?.dedupeKey).not.toBeNull();
});

it("reads Pi CLI usage and preserves identity across copied sessions", () => {
  const state = { sessionId: "s" };
  const records = piUsageFormat.parseProjected(
    {
      type: "message",
      id: "m",
      timestamp: "2026-11-01T12:00:00Z",
      message: {
        role: "assistant",
        provider: "anthropic",
        model: "claude-sonnet-4",
        usage: { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 },
      },
    },
    state,
  );
  expect(records[0]?.totals).toEqual({
    uncachedInputTokens: 10,
    cachedInputTokens: 30,
    cacheCreationTokens: 40,
    outputTokens: 20,
    reasoningTokens: 0,
  });
  expect(records[0]?.rateModel).toBe("claude-sonnet-4");
  expect(records[0]?.dedupeKey).toBe(
    JSON.stringify(["pi", "m", "2026-11-01T12:00:00Z", "anthropic/claude-sonnet-4"]),
  );
});

it("marks an invalid Codex ledger as malformed", () => {
  const state = initialCodexScanState();
  codexUsageFormat.parseProjected({ type: "turn_context", payload: { model: "gpt-5" } }, state);
  expect(
    codexUsageFormat.parseProjected(
      {
        type: "token_usage_record",
        timestamp: "2026-11-01T12:00:00Z",
        payload: { usage: { input_tokens: -1, output_tokens: 2 } },
      },
      state,
    ),
  ).toEqual([]);
  expect(state.malformedRecords).toBe(1);
});

it("retains explicit null dates and refuses uncertain Grok identities", () => {
  const pi = piUsageFormat.parseProjected(
    {
      type: "usage",
      id: "m",
      timestamp: null,
      provider: "openai",
      model: "gpt-5",
      usage: { input: 2, output: 3 },
    },
    { sessionId: "s" },
  );
  expect(pi[0]).toMatchObject({ timestampMs: null, dedupeKey: null });
  const grok = grokUsageFormat.parseProjected(
    {
      params: {
        sessionId: "s",
        update: {
          sessionUpdate: "turn_completed",
          prompt_id: "p",
          usage: { inputTokens: 2, outputTokens: 3 },
        },
      },
    },
    undefined,
  );
  expect(grok[0]).toMatchObject({ timestampMs: null, dedupeKey: null });
});
