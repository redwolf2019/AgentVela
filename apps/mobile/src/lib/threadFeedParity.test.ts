import { formatTodoListLabel } from "@t3tools/client-runtime/work-log/todo-list";
import {
  MessageId,
  NodeId,
  PlanId,
  ProviderInstanceId,
  ProviderThreadId,
  RunAttemptId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { buildThreadFeed, deriveThreadFeedPresentation } from "./threadActivity";

const threadId = ThreadId.make("thread-parity");
const runId = RunId.make("run-parity-1");
const rootNodeId = NodeId.make("root-parity-1");

function projected(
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

function baseItem(id: string, second: number, ordinal: number) {
  const iso = `2026-06-20T00:00:${String(second).padStart(2, "0")}.000Z`;
  const ts = DateTime.makeUnsafe(iso);
  return {
    id: TurnItemId.make(id),
    threadId,
    runId,
    nodeId: rootNodeId,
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
}

describe("Issue #15 Desktop/Mobile timeline parity fixtures", () => {
  it("renders tool group + standalone todo_list + trailing tool group matching Desktop Issue #15 screenshot", () => {
    const steps = [
      { id: "1", text: "Implement Issue 9 upload enhancements", status: "running" as const },
      { id: "2", text: "Test and browser-verify Issue 9", status: "pending" as const },
      { id: "3", text: "Review, commit, and merge Issue 9 PR", status: "pending" as const },
      { id: "4", text: "Implement Issue 10 remote Zed fixes", status: "pending" as const },
      { id: "5", text: "Test and browser-verify Issue 10", status: "pending" as const },
      { id: "6", text: "Review, commit, and merge Issue 10 PR", status: "pending" as const },
    ];
    const items: OrchestrationV2TurnItem[] = [
      {
        ...baseItem("u1", 1, 1),
        type: "user_message",
        messageId: MessageId.make("u1"),
        createdBy: "user",
        creationSource: "mobile",
        inputIntent: "turn_start",
        text: "Execute plan",
        attachments: [],
      },
      {
        ...baseItem("read-1", 2, 2),
        type: "dynamic_tool",
        toolName: "read_file",
        input: { path: "src/upload.ts" },
        output: "file contents",
      },
      {
        ...baseItem("cmd-1", 3, 3),
        type: "command_execution",
        input: "vp test run",
      },
      {
        ...baseItem("todo-1", 4, 4),
        type: "todo_list",
        planId: PlanId.make("plan-issue-9"),
        title: "Tasks",
        steps,
      },
      {
        ...baseItem("cmd-2", 5, 5),
        type: "command_execution",
        input: "git status",
      },
    ];

    const feed = buildThreadFeed(items.map(projected));
    const presented = deriveThreadFeedPresentation(
      feed,
      { runId, status: "running", startedAt: "2026-06-20T00:00:01.000Z", completedAt: null },
      new Set(),
      new Set(),
      "2026-06-20T00:00:01.000Z",
    );

    const todoRow = presented.find(
      (entry) =>
        entry.type === "activity-group" &&
        entry.activities.some((a) => a.projectedItem.item.type === "todo_list"),
    );
    expect(todoRow?.type).toBe("activity-group");
    if (todoRow?.type === "activity-group") {
      expect(todoRow.activities).toHaveLength(1);
      expect(todoRow.activities[0]?.summary).toBe(formatTodoListLabel(steps));
      expect(todoRow.activities[0]?.icon).toBe("checklist");
      expect(todoRow.activities[0]?.getFullDetail()).toContain(
        "◉ Implement Issue 9 upload enhancements",
      );
      expect(todoRow.activities[0]?.getFullDetail()).toContain(
        "○ Review, commit, and merge Issue 10 PR",
      );
    }

    const workToggle = presented.find((entry) => entry.type === "work-toggle");
    expect(workToggle).toBeDefined();
    const todoIndex = presented.indexOf(todoRow!);
    const preToggleIndex = presented.indexOf(workToggle!);
    expect(preToggleIndex).toBeLessThan(todoIndex);
    expect(presented.slice(todoIndex + 1).some((entry) => entry.type === "activity-group")).toBe(
      true,
    );
  });

  it("produces Desktop-equivalent rows for superseded attempts, pending approvals, and thread_created summaries", () => {
    const attempt1Id = RunAttemptId.make("att-1");
    const attempt2Id = RunAttemptId.make("att-2");
    const node1 = NodeId.make("node-att-1");
    const node2 = NodeId.make("node-att-2");
    const approvalReqId = RuntimeRequestId.make("req-approve-1");
    const attempts: OrchestrationV2RunAttempt[] = [
      {
        id: attempt1Id,
        runId,
        attemptOrdinal: 1,
        rootNodeId: node1,
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerThreadId: ProviderThreadId.make("pt-1"),
        providerTurnId: null,
        reason: "initial",
        status: "superseded",
        startedAt: DateTime.makeUnsafe("2026-06-20T00:00:01.000Z"),
        completedAt: DateTime.makeUnsafe("2026-06-20T00:00:03.000Z"),
      },
      {
        id: attempt2Id,
        runId,
        attemptOrdinal: 2,
        rootNodeId: node2,
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerThreadId: ProviderThreadId.make("pt-1"),
        providerTurnId: null,
        reason: "retry",
        status: "running",
        startedAt: DateTime.makeUnsafe("2026-06-20T00:00:04.000Z"),
        completedAt: null,
      },
    ];
    const items: OrchestrationV2TurnItem[] = [
      {
        ...baseItem("u1", 1, 1),
        nodeId: node1,
        type: "user_message",
        messageId: MessageId.make("u1"),
        createdBy: "user",
        creationSource: "mobile",
        inputIntent: "turn_start",
        text: "Run workflow",
        attachments: [],
      },
      {
        ...baseItem("old-cmd", 2, 2),
        nodeId: node1,
        type: "command_execution",
        input: "echo retry-me",
      },
      {
        ...baseItem("created", 4, 3),
        nodeId: node2,
        type: "thread_created",
        targetThreadId: ThreadId.make("child-thread-1"),
        targetRunId: null,
        targetProviderInstanceId: ProviderInstanceId.make("codex"),
        targetModel: "gpt-5",
      },
      {
        ...baseItem("pending-approval", 5, 4),
        nodeId: node2,
        type: "approval_request",
        status: "waiting",
        completedAt: null,
        requestId: approvalReqId,
        requestKind: "command",
        prompt: "git push",
      },
      {
        ...baseItem("final-reply", 6, 5),
        nodeId: node2,
        type: "assistant_message",
        messageId: MessageId.make("final-reply"),
        text: "Spawned Worker Thread and awaiting approval.",
        streaming: false,
      },
    ];

    const feed = buildThreadFeed(items.map(projected), { attempts });
    const presented = deriveThreadFeedPresentation(
      feed,
      { runId, status: "running", startedAt: "2026-06-20T00:00:01.000Z", completedAt: null },
      new Set(),
      new Set(),
      "2026-06-20T00:00:01.000Z",
      false,
      undefined,
      {
        toolCallVisibility: "showAll",
        revealedMessageId: null,
        pendingApprovalRequestIds: new Set([approvalReqId]),
      },
    );

    expect(presented.some((entry) => entry.id === `attempt-fold:${attempt1Id}`)).toBe(true);
    expect(
      presented.some(
        (entry) =>
          entry.type === "activity-group" &&
          entry.activities.length === 1 &&
          entry.activities[0]?.projectedItem.item.type === "approval_request",
      ),
    ).toBe(true);

    const settled = deriveThreadFeedPresentation(
      feed,
      {
        runId,
        status: "completed",
        startedAt: "2026-06-20T00:00:01.000Z",
        completedAt: "2026-06-20T00:00:07.000Z",
      },
      new Set(),
      new Set(),
      null,
    );
    expect(
      settled.some(
        (entry) =>
          entry.type === "activity-group" &&
          entry.id.startsWith("summary:") &&
          entry.activities[0]?.projectedItem.item.type === "thread_created",
      ),
    ).toBe(true);
    expect(settled.some((entry) => entry.type === "assistant-meta")).toBe(true);
  });
});
