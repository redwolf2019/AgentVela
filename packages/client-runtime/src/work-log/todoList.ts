import type {
  OrchestrationV2PlanArtifact,
  OrchestrationV2PlanStep,
  OrchestrationV2RunStatus,
  RunId,
} from "@t3tools/contracts";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

export type TaskListPlan = Extract<OrchestrationV2PlanArtifact, { readonly kind: "todo_list" }>;

export interface TaskListProjectionLike {
  readonly runs: ReadonlyArray<{
    readonly id: RunId;
    readonly ordinal: number;
    readonly status: OrchestrationV2RunStatus;
  }>;
  readonly plans: ReadonlyArray<OrchestrationV2PlanArtifact>;
}

const TASK_LIST_LIVE_RUN_STATUSES = new Set<OrchestrationV2RunStatus>([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

function isLiveRun(run: { readonly status: OrchestrationV2RunStatus }): boolean {
  return TASK_LIST_LIVE_RUN_STATUSES.has(run.status);
}

// Snapshots do not load plans in run order, and ended runs never close their todo list.
export function findLatestTaskList(projection: TaskListProjectionLike | null): TaskListPlan | null {
  if (projection === null) return null;
  const runOrdinals = new Map<RunId | null, number>(
    projection.runs.map((run) => [run.id, run.ordinal]),
  );
  let latest: TaskListPlan | null = null;
  for (const plan of projection.plans) {
    if (plan.kind !== "todo_list" || plan.status === "superseded") continue;
    if (
      latest === null ||
      (runOrdinals.get(plan.runId) ?? -1) >= (runOrdinals.get(latest.runId) ?? -1)
    ) {
      latest = plan;
    }
  }
  if (latest === null || latest.steps.length === 0) return null;
  const reporterId = latest.reportedByRunId ?? latest.runId;
  const reporter = projection.runs.find((run) => run.id === reporterId);
  if (reporter === undefined || isLiveRun(reporter)) return latest;
  if (latest.reportedByRunId === undefined && projection.runs.some(isLiveRun)) return latest;
  if (!latest.steps.some((step) => step.status === "running")) return latest;
  return {
    ...latest,
    steps: latest.steps.map((step) =>
      step.status === "running" ? { ...step, status: "pending" } : step,
    ),
  };
}

export function formatTodoListLabel(
  steps: ReadonlyArray<OrchestrationV2PlanStep>,
  resolve: MFunctionType = mFallback,
): string {
  const done = steps.filter((step) => step.status === "completed").length;
  const current =
    steps.find((step) => step.status === "running") ??
    steps.find((step) => step.status === "pending");
  return current
    ? resolve(msg("Tasks {done}/{total} · {current}"), {
        done,
        total: steps.length,
        current: current.text,
      })
    : resolve(msg("Tasks {done}/{total}"), { done, total: steps.length });
}

export function formatTodoListStepsText(steps: ReadonlyArray<OrchestrationV2PlanStep>): string {
  return steps
    .map(
      (step) =>
        `${step.status === "completed" ? "✓" : step.status === "running" ? "◉" : "○"} ${step.text}`,
    )
    .join("\n");
}
