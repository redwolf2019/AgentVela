import { expect, it } from "@effect/vitest";
import { initialCodexScanState } from "./codexState.ts";
import { codexUsageFormat, parseCodexLine } from "./codexUsage.ts";
import { totalTokens } from "../usageRecord.ts";

const counters = (input: number, output: number) => ({
  input_tokens: input,
  cached_input_tokens: 0,
  output_tokens: output,
  reasoning_output_tokens: 0,
  total_tokens: input + output,
});
const event = (payload: unknown, timestamp = "2026-11-01T12:00:00Z") =>
  JSON.stringify({ type: "event_msg", timestamp, payload });
const snapshot = (last: unknown, total?: unknown, timestamp?: string) =>
  event(
    { type: "token_count", info: { last_token_usage: last, total_token_usage: total } },
    timestamp,
  );
const context = (model = "gpt-5") => JSON.stringify({ type: "turn_context", payload: { model } });

it("deduplicates identified fork copies within their model provider", () => {
  const read = (session: string, provider: string) => {
    const state = initialCodexScanState();
    parseCodexLine(
      JSON.stringify({ type: "session_meta", payload: { id: session, model_provider: provider } }),
      state,
    );
    parseCodexLine(context(), state);
    return parseCodexLine(
      JSON.stringify({
        type: "token_usage_record",
        timestamp: "2026-11-01T12:00:00Z",
        payload: { response_id: "response-1", usage: counters(10, 2) },
      }),
      state,
    )[0]!;
  };
  expect(read("parent", "openai").dedupeKey).toBe(read("child", "openai").dedupeKey);
  expect(read("parent", "openai").dedupeKey).not.toBe(read("parent", "private").dedupeKey);
  expect(read("parent", "private").dedupeKey).not.toBe(read("other", "private").dedupeKey);
});

it("keeps cache and reasoning as subsets instead of counting them twice", () => {
  const state = initialCodexScanState();
  parseCodexLine(context(), state);
  const usage = {
    ...counters(100, 20),
    cached_input_tokens: 30,
    cache_write_input_tokens: 10,
    reasoning_output_tokens: 5,
  };
  const [record] = parseCodexLine(snapshot(usage, usage), state);
  expect(record?.totals).toEqual({
    uncachedInputTokens: 60,
    cachedInputTokens: 30,
    cacheCreationTokens: 10,
    outputTokens: 20,
    reasoningTokens: 5,
  });
  expect(totalTokens(record!.totals)).toBe(120);
  expect(parseCodexLine(snapshot(usage, usage), state)).toEqual([]);
});

it("counts equal requests when totals advance and ignores stale snapshots", () => {
  const state = initialCodexScanState();
  parseCodexLine(context(), state);
  const last = counters(100, 20);
  expect(parseCodexLine(snapshot(last, last), state)).toHaveLength(1);
  expect(parseCodexLine(snapshot(counters(20, 5), last), state)).toEqual([]);
  expect(parseCodexLine(snapshot(last, counters(200, 40)), state)).toHaveLength(1);
});

it("distinguishes a resumed process from a replay of the same request", () => {
  const state = initialCodexScanState();
  parseCodexLine(context(), state);
  const last = counters(100, 20);
  parseCodexLine(snapshot(last, last), state);
  parseCodexLine(snapshot(last, counters(200, 40)), state);
  expect(parseCodexLine(snapshot(last, last), state)).toEqual([]);
  expect(parseCodexLine(snapshot(last, last, "2026-11-01T13:00:00Z"), state)).toHaveLength(1);
});

it("uses identified request ledgers without billing their context snapshots again", () => {
  const state = initialCodexScanState();
  parseCodexLine(
    JSON.stringify({
      type: "session_meta",
      payload: { id: "session-1", model_provider: "openai" },
    }),
    state,
  );
  parseCodexLine(context(), state);
  const usage = counters(100, 20);
  const [record] = parseCodexLine(
    JSON.stringify({
      type: "token_usage_record",
      timestamp: "2026-11-01T12:00:00Z",
      payload: { response_id: "response-1", usage },
    }),
    state,
  );
  expect(record?.dedupeKey).toBe(JSON.stringify(["codex", "openai", "response-1"]));
  expect(parseCodexLine(snapshot(usage, usage), state)).toEqual([]);
});

it("does not consume usage before the model is known and reports inconsistent counts", () => {
  const state = initialCodexScanState();
  expect(parseCodexLine(snapshot(counters(100, 20)), state)).toEqual([]);
  expect(codexUsageFormat.readMalformedRecords?.(state)).toHaveLength(1);
  parseCodexLine(context(), state);
  expect(
    parseCodexLine(snapshot({ ...counters(100, 20), cached_input_tokens: 101 }), state),
  ).toEqual([]);
  expect(codexUsageFormat.readMalformedRecords?.(state)).toHaveLength(2);
  expect(parseCodexLine(snapshot(counters(100, 20)), state)).toHaveLength(1);
});

it("keeps an identified request completed immediately after a fork", () => {
  const state = initialCodexScanState();
  parseCodexLine(
    JSON.stringify({
      type: "session_meta",
      timestamp: "2026-11-01T12:00:00Z",
      payload: { id: "child", forked_from_id: "parent", model_provider: "openai" },
    }),
    state,
  );
  parseCodexLine(context(), state);
  const records = parseCodexLine(
    JSON.stringify({
      type: "token_usage_record",
      timestamp: "2026-11-01T12:00:00.500Z",
      payload: { response_id: "new-response", usage: counters(10, 2) },
    }),
    state,
  );
  expect(records).toHaveLength(1);
  expect(records[0]?.dedupeKey).not.toBeNull();
});

it("keeps two unidentified requests with equal token counts", () => {
  const state = initialCodexScanState();
  parseCodexLine(context(), state);
  expect(parseCodexLine(snapshot(counters(10, 2)), state)).toHaveLength(1);
  expect(
    parseCodexLine(snapshot(counters(10, 2), undefined, "2026-11-01T12:01:00Z"), state),
  ).toHaveLength(1);
});

it("retains an unfinished anonymous ledger request as uncertain at EOF", () => {
  const state = initialCodexScanState();
  parseCodexLine(context(), state);
  parseCodexLine(
    JSON.stringify({
      type: "token_usage_record",
      timestamp: "2026-11-01T12:00:00Z",
      payload: { usage: counters(10, 2) },
    }),
    state,
  );
  expect(codexUsageFormat.finish?.(state)).toMatchObject([
    { dedupeKey: null, totals: { uncachedInputTokens: 10, outputTokens: 2 } },
  ]);
  expect(codexUsageFormat.finish?.(state)).toEqual([]);
});
