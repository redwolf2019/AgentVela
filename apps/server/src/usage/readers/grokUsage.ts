import {
  tokenCount,
  totalTokens,
  type TranscriptUsageFormat,
  type UsageRecord,
} from "../usageRecord.ts";

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function totals(value: Record<string, unknown>) {
  const input = tokenCount(value.inputTokens);
  const cachedInputTokens = Math.min(input, tokenCount(value.cachedReadTokens));
  const cacheCreationTokens = Math.min(
    input - cachedInputTokens,
    tokenCount(value.cacheCreationTokens),
  );
  const outputTokens = tokenCount(value.outputTokens);
  return {
    uncachedInputTokens: input - cachedInputTokens - cacheCreationTokens,
    cachedInputTokens,
    cacheCreationTokens,
    outputTokens,
    reasoningTokens: Math.min(outputTokens, tokenCount(value.reasoningTokens)),
  };
}

function readTimestamp(record: Record<string, unknown>, params: Record<string, unknown>) {
  const precise = object(params._meta).agentTimestampMs;
  if (typeof precise === "number" && Number.isFinite(precise)) return precise;
  const timestamp = record.timestamp;
  return typeof timestamp === "number" && Number.isFinite(timestamp)
    ? timestamp > 1e12
      ? timestamp
      : timestamp * 1000
    : null;
}

function parseGrokRecord(value: unknown): readonly UsageRecord[] {
  const record = object(value);
  const params = object(record.params);
  const update = object(params.update);
  if (update.sessionUpdate !== "turn_completed") return [];
  const usage = object(update.usage);
  const time = readTimestamp(record, params);
  const timestampMs = time !== null && time >= 0 ? time : null;
  const sessionId = typeof params.sessionId === "string" ? params.sessionId : "";
  const promptId =
    typeof update.prompt_id === "string" && update.prompt_id.trim() ? update.prompt_id : null;
  const entries = Object.entries(object(usage.modelUsage));
  const models = entries.length > 0 ? entries : ([["grok", usage]] as const);
  return models.flatMap(([model, raw]) => {
    if (!model) return [];
    const modelUsage = object(raw);
    const normalized = totals(modelUsage);
    if (totalTokens(normalized) === 0) return [];
    const calls =
      tokenCount(modelUsage.modelCalls) || (models.length === 1 ? tokenCount(usage.modelCalls) : 1);
    return [
      {
        provider: "grok",
        timestampMs,
        model,
        sessionId,
        totals: normalized,
        speed: "standard" as const,
        ...(calls > 1 ? { modelCalls: calls } : {}),
        dedupeKey:
          !sessionId || promptId === null || timestampMs === null
            ? null
            : JSON.stringify([sessionId, promptId, timestampMs, model]),
      },
    ];
  });
}

export const grokUsageFormat: TranscriptUsageFormat<void> = {
  selectFields: {
    timestamp: true,
    params: {
      sessionId: true,
      _meta: { agentTimestampMs: true },
      update: { sessionUpdate: true, prompt_id: true, usage: true },
    },
  },
  usageMarkers: ['"turn_completed"'],
  parseLine: (line) => parseGrokRecord(JSON.parse(line)),
  parseProjected: parseGrokRecord,
};
