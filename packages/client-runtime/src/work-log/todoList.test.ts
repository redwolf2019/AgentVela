import { NodeId, PlanId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  findLatestTaskList,
  formatTodoListLabel,
  formatTodoListStepsText,
  type TaskListPlan,
} from "./todoList.ts";

function todoPlan(
  id: string,
  runId: string,
  steps: TaskListPlan["steps"],
  overrides?: Partial<TaskListPlan>,
): TaskListPlan {
  return {
    id: PlanId.make(id),
    threadId: ThreadId.make("thread-1"),
    runId: RunId.make(runId),
    nodeId: NodeId.make(`node-${id}`),
    kind: "todo_list",
    status: "active",
    steps,
    ...overrides,
  };
}

describe("todoList work-log helpers", () => {
  it("formats active and completed labels identically to Desktop", () => {
    expect(
      formatTodoListLabel([
        { id: "1", text: "Implement upload", status: "running" },
        { id: "2", text: "Verify upload", status: "pending" },
      ]),
    ).toBe("Tasks 0/2 · Implement upload");

    expect(
      formatTodoListLabel([
        { id: "1", text: "Implement upload", status: "completed" },
        { id: "2", text: "Verify upload", status: "completed" },
      ]),
    ).toBe("Tasks 2/2");
  });

  it("formats expanded step lines with status glyphs", () => {
    expect(
      formatTodoListStepsText([
        { id: "1", text: "Done step", status: "completed" },
        { id: "2", text: "Current step", status: "running" },
        { id: "3", text: "Next step", status: "pending" },
      ]),
    ).toBe("✓ Done step\n◉ Current step\n○ Next step");
  });

  it("selects latest non-superseded task list by run ordinal and settles running steps on ended runs", () => {
    const older = todoPlan("plan-1", "run-1", [{ id: "a", text: "Old", status: "completed" }]);
    const latest = todoPlan("plan-2", "run-2", [
      { id: "b", text: "Running step", status: "running" },
      { id: "c", text: "Pending step", status: "pending" },
    ]);
    const settled = findLatestTaskList({
      runs: [
        { id: RunId.make("run-2"), ordinal: 2, status: "completed" },
        { id: RunId.make("run-1"), ordinal: 1, status: "completed" },
      ],
      plans: [latest, older],
    });
    expect(settled?.id).toBe(latest.id);
    expect(settled?.steps.map((step) => step.status)).toEqual(["pending", "pending"]);

    const live = findLatestTaskList({
      runs: [{ id: RunId.make("run-2"), ordinal: 2, status: "running" }],
      plans: [latest],
    });
    expect(live).toBe(latest);
  });
});
