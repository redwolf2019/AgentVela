import { parseTimestampMs, type TranscriptUsageFormat, type UsageRecord } from "../usageRecord.ts";
import {
  CodexScanState,
  initialCodexScanState,
  readCodexTokenUsage,
  codexAttribution,
  codexRequestRecord,
  advanceCodexUsage,
  dateCodexBaseline,
  codexSpeed,
  noteMalformedRecord,
} from "./codexState.ts";
import { readCodexSnapshot } from "./codexSnapshot.ts";

function sessionMetadata(payload: Record<string, unknown>, state: CodexScanState) {
  if (state.sawSessionMeta) return;
  state.sawSessionMeta = true;
  const id = payload.id ?? payload.session_id;
  if (typeof id === "string") state.sessionId = id;
  if (typeof payload.model_provider === "string") state.modelProvider = payload.model_provider;
  const source = payload.source as
    | { subagent?: { thread_spawn?: { parent_thread_id?: unknown } } }
    | null
    | undefined;
  state.forked = [payload.forked_from_id, source?.subagent?.thread_spawn?.parent_thread_id].some(
    (id) => typeof id === "string" && id.trim().length > 0,
  );
}

function turnContext(payload: Record<string, unknown>, state: CodexScanState) {
  state.requestLedgerActive = false;
  if (typeof payload.model === "string") state.model = payload.model;
}

function requestLedger(
  payload: Record<string, unknown>,
  timestamp: unknown,
  state: CodexScanState,
): readonly UsageRecord[] {
  const timestampMs = parseTimestampMs(timestamp);
  const usage = readCodexTokenUsage(payload.usage);
  if (usage === null || timestampMs === null || !state.model) {
    noteMalformedRecord(state, timestampMs ?? 0);
    return [];
  }
  const responseId = payload.response_id;
  if (typeof responseId !== "string" || responseId.length === 0) {
    state.requestLedgerActive = false;
    (state.unreportedRequests ??= []).push({ ...codexAttribution(state, timestampMs), usage });
    return [];
  }
  const pending = state.unreportedRequests ?? [];
  state.requestLedgerActive = true;
  for (const request of pending)
    state.lastCumulativeUsage = advanceCodexUsage(state.lastCumulativeUsage, request.usage);
  state.lastCumulativeUsage = advanceCodexUsage(state.lastCumulativeUsage, usage);
  dateCodexBaseline(state, timestampMs);
  delete state.unreportedRequests;
  return [
    ...pending.map((request) => codexRequestRecord(state, request.usage, request)),
    {
      ...codexRequestRecord(state, usage, codexAttribution(state, timestampMs)),
      duplicationUncertain: state.forked && state.modelProvider !== "openai",
      dedupeKey:
        state.modelProvider === "openai"
          ? JSON.stringify(["codex", "openai", responseId])
          : state.sessionId.trim()
            ? JSON.stringify(["codex", state.sessionId, responseId])
            : null,
    },
  ];
}

function parseCodexRecord(parsed: unknown, state: CodexScanState): readonly UsageRecord[] {
  if (typeof parsed !== "object" || parsed === null) return [];
  const record = parsed as Record<string, unknown>;
  if (typeof record.payload !== "object" || record.payload === null) return [];
  const payload = record.payload as Record<string, unknown>;
  if (record.type === "session_meta") sessionMetadata(payload, state);
  else if (record.type === "turn_context") turnContext(payload, state);
  else if (record.type === "token_usage_record")
    return requestLedger(payload, record.timestamp, state);
  else if (payload.type === "thread_settings_applied") {
    const settings = payload.thread_settings;
    if (typeof settings === "object" && settings !== null)
      state.speed = codexSpeed((settings as Record<string, unknown>).service_tier);
  } else if (payload.type === "token_count") {
    const timestampMs = parseTimestampMs(record.timestamp);
    if (timestampMs === null || !state.model) noteMalformedRecord(state, timestampMs ?? 0);
    if (
      timestampMs !== null &&
      state.model &&
      typeof payload.info === "object" &&
      payload.info !== null
    ) {
      return readCodexSnapshot(payload.info as Record<string, unknown>, timestampMs, state);
    }
  }
  return [];
}

export function parseCodexLine(line: string, state: CodexScanState) {
  return parseCodexRecord(JSON.parse(line), state);
}

export const codexUsageFormat: TranscriptUsageFormat<CodexScanState> = {
  selectFields: {
    type: true,
    timestamp: true,
    payload: {
      type: true,
      id: true,
      session_id: true,
      model_provider: true,
      forked_from_id: true,
      source: { subagent: { thread_spawn: { parent_thread_id: true } } },
      response_id: true,
      model: true,
      thread_settings: { service_tier: true },
      info: { last_token_usage: true, total_token_usage: true },
      usage: true,
    },
  },
  usageMarkers: [
    '"token_count"',
    '"token_usage_record"',
    '"turn_context"',
    '"thread_settings_applied"',
    '"session_meta"',
  ],
  parseLine: parseCodexLine,
  parseProjected: parseCodexRecord,
  state: { initial: initialCodexScanState, schema: CodexScanState },
  readMalformedRecords: (state) => state.malformedRecordTimestamps ?? [],
  finish: (state) => {
    const pending = state.unreportedRequests ?? [];
    delete state.unreportedRequests;
    return pending.map((request) => codexRequestRecord(state, request.usage, request));
  },
};
