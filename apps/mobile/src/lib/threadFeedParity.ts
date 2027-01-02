import { isLiveSubagentTurnItem } from "@t3tools/client-runtime/state/subagentRuntime";
import {
  RunId,
  type OrchestrationV2TurnItem,
  type RunAttemptId,
  type RuntimeRequestId,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";
import type { ThreadFeedActivity, ThreadFeedEntry } from "./threadActivity";

type FeedActivityGroup = Extract<ThreadFeedEntry, { readonly type: "activity-group" }>;

export function isPendingApprovalActivity(
  activity: ThreadFeedActivity,
  pendingApprovalRequestIds?: ReadonlySet<RuntimeRequestId>,
): boolean {
  const item = activity.projectedItem.item;
  return (
    item.type === "approval_request" &&
    pendingApprovalRequestIds !== undefined &&
    pendingApprovalRequestIds.has(item.requestId)
  );
}

export function splitPendingApprovalActivityGroup(
  entry: FeedActivityGroup,
  pendingApprovalRequestIds?: ReadonlySet<RuntimeRequestId>,
): ReadonlyArray<FeedActivityGroup> {
  if (!pendingApprovalRequestIds || pendingApprovalRequestIds.size === 0) return [entry];
  if (!entry.activities.some((a) => isPendingApprovalActivity(a, pendingApprovalRequestIds))) {
    return [entry];
  }
  const segments: FeedActivityGroup[] = [];
  let buffer: ThreadFeedActivity[] = [];
  const flushBuffer = () => {
    if (buffer.length === 0) return;
    segments.push({
      ...entry,
      id:
        segments.length === 0 && buffer[0] === entry.activities[0]
          ? entry.id
          : `${entry.id}:part:${buffer[0]!.id}`,
      createdAt: buffer[0]!.createdAt,
      activities: buffer,
    });
    buffer = [];
  };
  for (const activity of entry.activities) {
    if (isPendingApprovalActivity(activity, pendingApprovalRequestIds)) {
      flushBuffer();
      segments.push({
        ...entry,
        id:
          entry.activities.length === 1
            ? entry.id
            : `${entry.id}:approval:${activity.projectedItem.item.id}`,
        createdAt: activity.createdAt,
        activities: [activity],
      });
    } else {
      buffer.push(activity);
    }
  }
  flushBuffer();
  return segments;
}
type SourceFeedEntry = Exclude<
  ThreadFeedEntry,
  {
    readonly type: "run-fold" | "work-toggle" | "thinking" | "viewed-images" | "assistant-meta";
  }
>;

const PERSISTENT_RESOURCE_ITEM_TYPES = new Set<OrchestrationV2TurnItem["type"]>([
  "fork",
  "thread_created",
  "secret_request",
  "link_request",
]);

export function isForkActivityGroup(entry: FeedActivityGroup): boolean {
  return entry.activities.length === 1 && entry.activities[0]?.projectedItem.item.type === "fork";
}

export function isThreadCreatedActivityGroup(entry: FeedActivityGroup): boolean {
  return (
    entry.activities.length === 1 &&
    entry.activities[0]?.projectedItem.item.type === "thread_created"
  );
}

export function isRunInterruptActivityGroup(entry: FeedActivityGroup): boolean {
  return (
    entry.activities.length === 1 &&
    entry.activities[0]?.projectedItem.item.type === "run_interrupt_result"
  );
}

export interface MobileSupersededAttemptFold {
  readonly attemptId: RunAttemptId;
  readonly runId: RunId;
  readonly foldRunId: RunId;
  readonly createdAt: string;
  readonly hiddenEntryIds: ReadonlySet<string>;
  readonly deferredWorkItemIds: ReadonlyArray<string>;
  readonly label: string;
}

function entrySupersededAttempt(
  entry: SourceFeedEntry,
): { readonly id: RunAttemptId; readonly runId: RunId } | null {
  if (entry.type === "message") {
    if (
      entry.message.attemptStatus !== "superseded" ||
      !entry.message.attemptId ||
      !entry.message.runId
    ) {
      return null;
    }
    return { id: entry.message.attemptId, runId: entry.message.runId };
  }
  if (entry.type === "activity-group") {
    const first = entry.activities[0];
    if (!first || first.attemptStatus !== "superseded" || !first.attemptId || !first.runId) {
      return null;
    }
    return { id: first.attemptId, runId: first.runId };
  }
  return null;
}

function entryStaysOutOfSupersededFold(entry: SourceFeedEntry): boolean {
  if (entry.type === "message") return entry.message.role === "user";
  if (entry.type === "html-render" || entry.type === "mcp-app" || entry.type === "sent-message") {
    return true;
  }
  return entry.activities.some((activity) => {
    const item = activity.projectedItem.item;
    return (
      item.type === "handoff" ||
      item.type === "system_notice" ||
      PERSISTENT_RESOURCE_ITEM_TYPES.has(item.type) ||
      isLiveSubagentTurnItem(item)
    );
  });
}

export function deriveMobileSupersededAttemptFolds(
  sourceFeed: ReadonlyArray<SourceFeedEntry>,
  failedRunIds: ReadonlySet<RunId>,
  retainedAnswerIds: ReadonlySet<string>,
  resolve: MessageResolver,
): ReadonlyMap<string, MobileSupersededAttemptFold> {
  const retainedAttemptIds = new Set<RunAttemptId>();
  for (const entry of sourceFeed) {
    if (entry.type !== "message" || !retainedAnswerIds.has(entry.message.id)) continue;
    const attempt = entrySupersededAttempt(entry);
    if (attempt !== null) retainedAttemptIds.add(attempt.id);
  }
  const byAttempt = new Map<RunAttemptId, { runId: RunId; entries: SourceFeedEntry[] }>();
  for (const entry of sourceFeed) {
    const attempt = entrySupersededAttempt(entry);
    if (
      attempt === null ||
      retainedAttemptIds.has(attempt.id) ||
      failedRunIds.has(attempt.runId) ||
      entryStaysOutOfSupersededFold(entry)
    ) {
      continue;
    }
    const existing = byAttempt.get(attempt.id);
    if (existing) existing.entries.push(entry);
    else byAttempt.set(attempt.id, { runId: attempt.runId, entries: [entry] });
  }
  const folds = new Map<string, MobileSupersededAttemptFold>();
  for (const [attemptId, group] of byAttempt) {
    const first = group.entries[0];
    if (!first) continue;
    const deferredWorkItemIds = group.entries.flatMap((entry) =>
      entry.type === "activity-group"
        ? entry.activities.flatMap((activity) =>
            activity.projectedItem.item.deferredWork
              ? [String(activity.projectedItem.sourceItemId)]
              : [],
          )
        : [],
    );
    folds.set(first.id, {
      attemptId,
      runId: group.runId,
      foldRunId: RunId.make(`attempt:${attemptId}`),
      createdAt: first.createdAt,
      hiddenEntryIds: new Set(group.entries.map((entry) => entry.id)),
      deferredWorkItemIds,
      label: resolve(msg("Superseded attempt")),
    });
  }
  return folds;
}

export function attachMobileCreatedThreadSummaries(
  rows: ReadonlyArray<ThreadFeedEntry>,
  sourceFeed: ReadonlyArray<SourceFeedEntry>,
  collapsedEntryIds: ReadonlySet<string>,
  terminalAnswerIds: ReadonlySet<string>,
): ThreadFeedEntry[] {
  const createdByRun = new Map<RunId, FeedActivityGroup[]>();
  for (const entry of sourceFeed) {
    if (entry.type !== "activity-group" || !isThreadCreatedActivityGroup(entry) || !entry.runId) {
      continue;
    }
    const list = createdByRun.get(entry.runId) ?? [];
    list.push(entry);
    createdByRun.set(entry.runId, list);
  }
  if (createdByRun.size === 0) return [...rows];

  const terminalIndexes = new Map<RunId, number>();
  for (const [index, row] of rows.entries()) {
    if (
      row.type === "message" &&
      row.message.role === "assistant" &&
      row.message.runId !== null &&
      terminalAnswerIds.has(row.message.id)
    ) {
      terminalIndexes.set(row.message.runId, index);
    }
  }
  if (terminalIndexes.size === 0) return [...rows];

  return rows.flatMap((row, index): ThreadFeedEntry[] => {
    if (row.type === "activity-group" && isThreadCreatedActivityGroup(row) && row.runId !== null) {
      const terminalIndex = terminalIndexes.get(row.runId);
      if (terminalIndex !== undefined && (collapsedEntryIds.has(row.id) || index > terminalIndex)) {
        return [];
      }
    }
    if (
      row.type === "message" &&
      row.message.role === "assistant" &&
      row.message.runId !== null &&
      terminalAnswerIds.has(row.message.id)
    ) {
      return [
        row,
        ...(createdByRun.get(row.message.runId) ?? []).map((entry): FeedActivityGroup => ({
          ...entry,
          id: `summary:${entry.id}`,
          resourceSummary: true,
        })),
      ];
    }
    return [row];
  });
}

function rowCountsAsTrailingAssistantWork(row: ThreadFeedEntry, runId: RunId): boolean {
  if (row.type === "work-toggle") return row.runId === runId;
  if (row.type !== "activity-group" || row.runId !== runId) return false;
  if (row.resourceSummary || isRunInterruptActivityGroup(row)) return true;
  return row.activities.some(
    (activity: ThreadFeedActivity) =>
      activity.toolLike ||
      (activity.projectedItem.item.type === "error" &&
        activity.projectedItem.item.status === "failed"),
  );
}

export function attachMobileTrailingAssistantMeta(
  rows: ReadonlyArray<ThreadFeedEntry>,
  terminalAnswerIds: ReadonlySet<string>,
  activeRunId: RunId | null,
  runlessWorkActive: boolean,
): ThreadFeedEntry[] {
  const movedMessageIds = new Set<string>();
  const metaAfterIndex = new Map<
    number,
    Extract<ThreadFeedEntry, { readonly type: "assistant-meta" }>
  >();

  for (const [messageIndex, row] of rows.entries()) {
    if (
      row.type !== "message" ||
      row.message.role !== "assistant" ||
      row.message.runId === null ||
      row.message.streaming ||
      !terminalAnswerIds.has(row.message.id) ||
      row.message.runId === activeRunId ||
      (row.message.runId === null && runlessWorkActive)
    ) {
      continue;
    }
    const runId = row.message.runId;
    let lastTrailingIndex = -1;
    let hasTrailingWork = false;
    for (let index = messageIndex + 1; index < rows.length; index += 1) {
      const candidate = rows[index]!;
      if (candidate.type === "message") break;
      if (rowCountsAsTrailingAssistantWork(candidate, runId)) {
        hasTrailingWork = true;
        lastTrailingIndex = index;
      } else if (
        hasTrailingWork &&
        candidate.type === "activity-group" &&
        candidate.runId === runId
      ) {
        lastTrailingIndex = index;
      }
    }
    if (lastTrailingIndex < 0) continue;
    movedMessageIds.add(row.id);
    metaAfterIndex.set(lastTrailingIndex, {
      type: "assistant-meta",
      id: `assistant-meta:${row.message.id}`,
      createdAt: rows[lastTrailingIndex]?.createdAt ?? row.message.updatedAt,
      runId,
      message: row.message,
    });
  }

  if (metaAfterIndex.size === 0) return [...rows];

  const output: ThreadFeedEntry[] = [];
  for (const [index, row] of rows.entries()) {
    if (row.type === "message" && movedMessageIds.has(row.id)) {
      output.push({ ...row, assistantMetaBelow: true });
    } else {
      output.push(row);
    }
    const meta = metaAfterIndex.get(index);
    if (meta) output.push(meta);
  }
  return output;
}
