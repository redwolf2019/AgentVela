import {
  parseTimestampMs,
  tokenCount,
  type TranscriptUsageFormat,
  type UsageRecord,
} from "../usageRecord.ts";

const CLAUDE_SYNTHETIC_MODEL = "<synthetic>";

function claudeTotals(usage: Record<string, unknown>) {
  return {
    uncachedInputTokens: tokenCount(usage.input_tokens),
    cachedInputTokens: tokenCount(usage.cache_read_input_tokens),
    cacheCreationTokens: tokenCount(usage.cache_creation_input_tokens),
    outputTokens: tokenCount(usage.output_tokens),
    reasoningTokens: 0,
  };
}

function cacheCreation1h(usage: Record<string, unknown>) {
  const split = usage.cache_creation;
  if (typeof split !== "object" || split === null) return {};
  const tokens = tokenCount((split as Record<string, unknown>).ephemeral_1h_input_tokens);
  return tokens > 0 ? { cacheCreation1hTokens: tokens } : {};
}

function advisorRecords(usage: Record<string, unknown>, executor: UsageRecord) {
  const records = [executor];
  const iterations: readonly unknown[] = Array.isArray(usage.iterations) ? usage.iterations : [];
  for (const [index, iteration] of iterations.entries()) {
    if (typeof iteration !== "object" || iteration === null) continue;
    const advisor = iteration as Record<string, unknown>;
    if (
      advisor.type !== "advisor_message" ||
      typeof advisor.model !== "string" ||
      !advisor.model ||
      advisor.model === CLAUDE_SYNTHETIC_MODEL
    )
      continue;
    records.push({
      ...executor,
      model: advisor.model,
      totals: claudeTotals(advisor),
      cacheCreation1hTokens: 0,
      ...cacheCreation1h(advisor),
      dedupeKey: executor.dedupeKey === null ? null : `${executor.dedupeKey}:advisor:${index}`,
    });
  }
  return records;
}

function parseClaudeRecord(parsed: unknown): readonly UsageRecord[] {
  if (typeof parsed !== "object" || parsed === null) return [];
  const record = parsed as Record<string, unknown>;
  if (record.type !== "assistant" || typeof record.message !== "object" || record.message === null)
    return [];
  const message = record.message as Record<string, unknown>;
  if (typeof message.usage !== "object" || message.usage === null) return [];
  const usage = message.usage as Record<string, unknown>;
  const timestampMs = parseTimestampMs(record.timestamp);
  if (
    typeof message.model !== "string" ||
    !message.model ||
    message.model === CLAUDE_SYNTHETIC_MODEL
  )
    return [];
  const messageId = typeof message.id === "string" && message.id.trim() ? message.id : null;
  const requestId =
    typeof record.requestId === "string" && record.requestId.trim() ? record.requestId : null;
  return advisorRecords(usage, {
    provider: "claude",
    timestampMs,
    model: message.model,
    sessionId: typeof record.sessionId === "string" ? record.sessionId : "",
    totals: claudeTotals(usage),
    ...cacheCreation1h(usage),
    speed: usage.speed === "fast" ? "fast" : "standard",
    dedupeKey:
      messageId === null && requestId === null ? null : JSON.stringify([messageId, requestId]),
  });
}

function parseClaudeLine(line: string) {
  return parseClaudeRecord(JSON.parse(line));
}

export const claudeUsageFormat: TranscriptUsageFormat<void> = {
  selectFields: {
    type: true,
    timestamp: true,
    requestId: true,
    sessionId: true,
    message: { id: true, model: true, usage: true },
  },
  usageMarkers: ['"usage"'],
  parseLine: parseClaudeLine,
  parseProjected: parseClaudeRecord,
};
