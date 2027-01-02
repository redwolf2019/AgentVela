import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import { MessageId, type OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export interface ThreadTurnSummary {
  readonly messageId: MessageId;
  readonly turnNumber: number;
  readonly preview: string;
  readonly createdAt: string;
}

export interface ThreadSearchMatch {
  readonly messageId: MessageId;
  readonly role: "user" | "assistant" | "plan";
  readonly preview: string;
}

function singleLineSnippet(text: string, maxLength = 120): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxLength) return collapsed;
  return `${collapsed.slice(0, maxLength - 1).trimEnd()}…`;
}

export function extractThreadTurns(
  rows: ReadonlyArray<ThreadStructureVisibleTurnItem | OrchestrationV2ProjectedTurnItem>,
): ReadonlyArray<ThreadTurnSummary> {
  const turns: ThreadTurnSummary[] = [];
  for (const row of rows) {
    const { item } = row;
    if (item.type !== "user_message" || item.inputIntent === "steer") continue;
    turns.push({
      messageId: item.messageId,
      turnNumber: turns.length + 1,
      preview: singleLineSnippet(item.text),
      createdAt: DateTime.formatIso(item.startedAt ?? item.updatedAt),
    });
  }
  return turns;
}

export function findThreadMessageMatches(
  rows: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  query: string,
): ReadonlyArray<ThreadSearchMatch> {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  const matches: ThreadSearchMatch[] = [];
  for (const row of rows) {
    const { item } = row;
    if (item.type === "user_message" && item.text.toLocaleLowerCase().includes(needle)) {
      matches.push({
        messageId: item.messageId,
        role: "user",
        preview: singleLineSnippet(item.text),
      });
    } else if (
      item.type === "assistant_message" &&
      item.text.toLocaleLowerCase().includes(needle)
    ) {
      matches.push({
        messageId: item.messageId,
        role: "assistant",
        preview: singleLineSnippet(item.text),
      });
    } else if (
      item.type === "proposed_plan" &&
      item.markdown.toLocaleLowerCase().includes(needle)
    ) {
      matches.push({
        messageId: MessageId.make(item.id),
        role: "plan",
        preview: singleLineSnippet(item.markdown),
      });
    }
  }
  return matches;
}

export function cycleMatchIndex(current: number, total: number, direction: 1 | -1): number {
  if (total <= 0) return -1;
  if (current < 0 || current >= total) return direction > 0 ? 0 : total - 1;
  return (current + direction + total) % total;
}
