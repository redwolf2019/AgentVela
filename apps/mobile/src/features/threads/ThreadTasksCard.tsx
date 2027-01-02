import { findLatestTaskList, type TaskListPlan } from "@t3tools/client-runtime/work-log/todo-list";
import type { OrchestrationV2PlanStep, ScopedThreadRef } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useThreadOutline } from "../../state/use-thread-detail";
import { ThreadDisclosureChevron } from "./thread-work-log";

const STATUS_LABEL = {
  pending: msg("Pending", { $context: "task step that has not started" }),
  running: msg("Running"),
  completed: msg("Completed"),
} satisfies Record<OrchestrationV2PlanStep["status"], ReturnType<typeof msg>>;

function StepIcon({ status }: { readonly status: OrchestrationV2PlanStep["status"] }) {
  if (status === "completed") {
    return (
      <SymbolView
        name="checkmark"
        size={13}
        tintColorClassName="accent-adaptive-emerald-600-400"
        type="monochrome"
      />
    );
  }
  if (status === "running") {
    return (
      <SymbolView
        name="circle.inset.filled"
        size={13}
        tintColorClassName="accent-primary"
        type="monochrome"
      />
    );
  }
  return (
    <SymbolView name="circle" size={13} tintColorClassName="accent-icon-subtle" type="monochrome" />
  );
}

export function TaskStepRow({ step }: { readonly step: OrchestrationV2PlanStep }) {
  const m = useMessages();
  return (
    <View
      accessible
      accessibilityLabel={`${m(STATUS_LABEL[step.status])}: ${step.text}`}
      className="flex-row items-start gap-2 px-3 py-1"
    >
      <View className="mt-0.5 h-4 w-4 shrink-0 items-center justify-center">
        <StepIcon status={step.status} />
      </View>
      <Text
        className={cn(
          "min-w-0 flex-1 text-xs leading-relaxed",
          step.status === "completed"
            ? "text-foreground-muted opacity-60"
            : step.status === "running"
              ? "text-foreground"
              : "text-foreground-muted",
        )}
      >
        {step.text}
      </Text>
      {step.durationMs !== undefined ? (
        <Text className="shrink-0 text-2xs tabular-nums text-foreground-muted opacity-60">
          {formatDuration(step.durationMs, m)}
        </Text>
      ) : null}
    </View>
  );
}

export function ThreadTasksList({ plan }: { readonly plan: TaskListPlan }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const done = plan.steps.filter((step) => step.status === "completed").length;
  const total = plan.steps.length;
  const current =
    plan.steps.find((step) => step.status === "running") ??
    plan.steps.find((step) => step.status === "pending");
  const summary = current?.text ?? gt("All done");
  const allDone = done === total;

  return (
    <View className="mx-4 mb-1.5 overflow-hidden rounded-2xl border border-border bg-card">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={
          expanded
            ? gt("Collapse tasks, {done} of {total} completed", { done, total })
            : gt("Expand tasks, {done} of {total} completed", { done, total })
        }
        onPress={() => {
          void Haptics.selectionAsync();
          setExpanded((value) => !value);
        }}
        className="min-h-10 flex-row items-center gap-2 px-3 py-2 active:opacity-70"
      >
        <SymbolView
          name="checklist"
          size={14}
          tintColorClassName="accent-icon-subtle"
          type="monochrome"
        />
        <Text className="shrink-0 font-t3-medium text-xs text-foreground-muted">{gt("Tasks")}</Text>
        {!expanded ? (
          <Text numberOfLines={1} className="min-w-0 flex-1 text-xs text-foreground">
            {summary}
          </Text>
        ) : (
          <View className="flex-1" />
        )}
        <Text
          className={cn(
            "shrink-0 font-t3-medium text-2xs tabular-nums",
            allDone ? "text-adaptive-emerald-600-400" : "text-foreground-muted",
          )}
        >
          {done}/{total}
        </Text>
        <ThreadDisclosureChevron
          expanded={expanded}
          collapsedDirection="right"
          size={11}
          tintColorClassName="accent-icon-subtle"
        />
      </Pressable>
      {expanded ? (
        <ScrollView
          nestedScrollEnabled
          className="max-h-44 border-t border-border/60 py-1"
          showsVerticalScrollIndicator
        >
          {plan.steps.map((step) => (
            <TaskStepRow key={step.id} step={step} />
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

export function ThreadTasksCard(props: { readonly threadRef: ScopedThreadRef | null }) {
  const outline = useThreadOutline(props.threadRef);
  const plan = findLatestTaskList(outline?.projection ?? null);
  if (plan === null) return null;
  return <ThreadTasksList plan={plan} />;
}
