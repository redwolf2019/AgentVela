import {
  MessageId,
  NodeId,
  PlanId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  cycleMatchIndex,
  extractThreadTurns,
  findThreadMessageMatches,
} from "./threadNavigation.logic";

const threadId = ThreadId.make("thread-nav-1");
const runId = RunId.make("run-nav-1");

function makeRow(
  item: OrchestrationV2TurnItem,
  position: number,
): OrchestrationV2ProjectedTurnItem {
  return {
    position,
    sourceThreadId: threadId,
    sourceItemId: item.id,
    visibility: "local",
    item,
  };
}

describe("threadNavigation.logic", () => {
  const base = (id: string, ordinal: number) => {
    const ts = DateTime.makeUnsafe(`2026-06-20T00:00:0${ordinal}.000Z`);
    return {
      id: TurnItemId.make(id),
      threadId,
      runId,
      nodeId: NodeId.make("node-1"),
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal,
      status: "completed" as const,
      title: null,
      startedAt: ts,
      updatedAt: ts,
      completedAt: ts,
    };
  };

  const rows: OrchestrationV2ProjectedTurnItem[] = [
    makeRow(
      {
        ...base("u1", 1),
        type: "user_message",
        messageId: MessageId.make("msg-u1"),
        createdBy: "user",
        creationSource: "mobile",
        inputIntent: "turn_start",
        text: "First prompt about\n  todo lists",
        attachments: [],
      },
      0,
    ),
    makeRow(
      {
        ...base("s1", 2),
        type: "user_message",
        messageId: MessageId.make("msg-s1"),
        createdBy: "user",
        creationSource: "mobile",
        inputIntent: "steer",
        text: "Steer refinement",
        attachments: [],
      },
      1,
    ),
    makeRow(
      {
        ...base("a1", 3),
        type: "assistant_message",
        messageId: MessageId.make("msg-a1"),
        text: "Implemented TODO parity.",
        streaming: false,
      },
      2,
    ),
    makeRow(
      {
        ...base("p1", 4),
        type: "proposed_plan",
        planId: PlanId.make("plan-1"),
        markdown: "# Parity Plan\nAdd todo list row.",
        streaming: false,
      },
      3,
    ),
  ];

  it("extracts non-steer user turns in order with collapsed single-line previews", () => {
    expect(extractThreadTurns(rows)).toEqual([
      {
        messageId: MessageId.make("msg-u1"),
        turnNumber: 1,
        preview: "First prompt about todo lists",
        createdAt: "2026-06-20T00:00:01.000Z",
      },
    ]);
  });

  it("matches case-insensitively across user messages, assistant messages, and proposed plans", () => {
    const matches = findThreadMessageMatches(rows, "TODO");
    expect(matches.map((match) => [match.role, match.messageId])).toEqual([
      ["user", MessageId.make("msg-u1")],
      ["assistant", MessageId.make("msg-a1")],
      ["plan", MessageId.make("p1")],
    ]);
    expect(findThreadMessageMatches(rows, "   ")).toEqual([]);
  });

  it("cycles match indices wrapping cleanly in both directions", () => {
    expect(cycleMatchIndex(0, 3, 1)).toBe(1);
    expect(cycleMatchIndex(2, 3, 1)).toBe(0);
    expect(cycleMatchIndex(0, 3, -1)).toBe(2);
    expect(cycleMatchIndex(0, 0, 1)).toBe(-1);
  });
});
