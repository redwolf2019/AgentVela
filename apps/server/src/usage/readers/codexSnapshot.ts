import type { UsageRecord } from "../usageRecord.ts";
import {
  type CodexScanState,
  type CodexTokenUsage,
  type CodexUnreportedRequest,
  CODEX_USAGE_FIELDS,
  readCodexTokenUsage,
  rebaseCodexUsage,
  advanceCodexUsage,
  dateCodexBaseline,
  unreportedRequests,
  discardedRequests,
  noteMalformedRecord,
  codexRequestRecord,
  codexAttribution,
} from "./codexState.ts";

interface Snapshot {
  timestampMs: number;
  last: CodexTokenUsage;
  cumulative: CodexTokenUsage | null;
  previous: CodexTokenUsage | null;
  latest: number | undefined;
  pending: readonly CodexUnreportedRequest[] | undefined;
}

function recoverRequests(state: CodexScanState, snapshot: Snapshot, lowered: boolean) {
  const { previous, cumulative, last, pending, latest, timestampMs } = snapshot;
  const bridged = unreportedRequests(previous, cumulative!, last, pending);
  if (bridged !== null) return bridged;
  const replayed =
    latest !== undefined &&
    (timestampMs < latest ||
      (timestampMs === latest &&
        lowered &&
        cumulative!.input_tokens + cumulative!.output_tokens > 0));
  if (replayed) {
    state.lastCumulativeUsage = previous;
    if (pending !== undefined) state.unreportedRequests = [...pending];
  }
  noteMalformedRecord(state, timestampMs);
  return null;
}

function reconcileCumulative(
  state: CodexScanState,
  snapshot: Snapshot,
): readonly CodexUnreportedRequest[] | null {
  const { previous, cumulative, last, pending, latest, timestampMs } = snapshot;
  if (cumulative === null) {
    const advanced = advanceCodexUsage(previous, last);
    if (advanced === null) {
      noteMalformedRecord(state, timestampMs);
      return null;
    }
    state.lastCumulativeUsage = advanced;
    dateCodexBaseline(state, timestampMs);
    return [];
  }
  const restarted = CODEX_USAGE_FIELDS.every((key) => cumulative[key] === last[key]);
  const sequenceStart = JSON.stringify([timestampMs, last]);
  if (restarted && sequenceStart === state.sequenceStartSignature) {
    state.lastCumulativeUsage = previous;
    if (latest === undefined) delete state.latestCumulativeAtMs;
    return null;
  }
  const lowered =
    previous !== null && CODEX_USAGE_FIELDS.some((key) => cumulative[key] < previous[key]);
  const rewound = lowered && latest !== undefined && timestampMs > latest;
  const reconciled =
    previous === null || rewound
      ? readCodexTokenUsage(
          Object.fromEntries(CODEX_USAGE_FIELDS.map((key) => [key, cumulative[key] - last[key]])),
        ) !== null
      : CODEX_USAGE_FIELDS.every((key) => cumulative[key] - previous[key] === last[key]);
  if (!restarted && !reconciled) return recoverRequests(state, snapshot, lowered);
  if (!restarted && rewound)
    noteMalformedRecord(state, timestampMs, discardedRequests(pending, last));
  if (restarted) state.sequenceStartSignature = sequenceStart;
  return [];
}

function billSnapshot(state: CodexScanState, snapshot: Snapshot): readonly UsageRecord[] {
  const { last, cumulative, previous, timestampMs } = snapshot;
  if (last.input_tokens + last.output_tokens === 0) {
    return [];
  }
  if (
    cumulative !== null &&
    previous !== null &&
    CODEX_USAGE_FIELDS.every((key) => cumulative[key] === previous[key])
  )
    return [];
  if (last.total_tokens !== last.input_tokens + last.output_tokens) {
    noteMalformedRecord(state, timestampMs);
    return [];
  }
  const unreported = reconcileCumulative(state, snapshot);
  if (unreported === null) return [];
  return [
    ...unreported.map((request) => codexRequestRecord(state, request.usage, request)),
    codexRequestRecord(state, last, codexAttribution(state, timestampMs)),
  ];
}

export function readCodexSnapshot(
  info: Record<string, unknown>,
  timestampMs: number,
  state: CodexScanState,
): readonly UsageRecord[] {
  const last = readCodexTokenUsage(info.last_token_usage);
  const hasCumulative = info.total_token_usage !== undefined && info.total_token_usage !== null;
  const cumulative = hasCumulative ? readCodexTokenUsage(info.total_token_usage) : null;
  const snapshot = {
    timestampMs,
    cumulative,
    previous: state.lastCumulativeUsage,
    latest: state.latestCumulativeAtMs,
    pending: state.unreportedRequests,
  };
  if (state.requestLedgerActive) {
    if (cumulative !== null) rebaseCodexUsage(state, cumulative, timestampMs);
    return [];
  }
  if (cumulative !== null) rebaseCodexUsage(state, cumulative, timestampMs);
  if (last === null || (hasCumulative && cumulative === null)) {
    noteMalformedRecord(state, timestampMs);
    return [];
  }
  return billSnapshot(state, { ...snapshot, last });
}
