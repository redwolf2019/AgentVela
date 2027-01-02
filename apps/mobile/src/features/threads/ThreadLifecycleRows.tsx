import { useAtomValue } from "@effect/atom-react";
import { runStopReasonLabel } from "@t3tools/client-runtime/contract-labels";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { notificationChildThreadId } from "@t3tools/client-runtime/state/thread-execution";
import { t3ToolResultIndicatesFailure } from "@t3tools/client-runtime/t3ToolSummary";
import { splitThreadNames } from "@t3tools/client-runtime/thread-origin";
import { resolveWorkEntryToolPresentation } from "@t3tools/client-runtime/work-log/presentation";
import {
  subagentResumedSince,
  threadReadTargetId,
  threadReadTargetTitle,
} from "@t3tools/client-runtime/work-log/thread-links";
import {
  ThreadId,
  type EnvironmentId,
  type NodeId,
  type OrchestrationV2Notification,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadReference,
  type OrchestrationV2TurnItem,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { msg, T, useGT, useMessages, Var } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View, type ColorValue } from "react-native";

import { T3Wordmark } from "../../components/T3Wordmark";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import type { MessageResolver } from "../../i18n/messages";
import type { ThreadFeedActivity } from "../../lib/threadActivity";
import { useQuietThreadShellSelector } from "../../state/entities";
import { environmentThreadDetails } from "../../state/threads";
import { SubagentProviderMark, useSubagentProvider } from "./SubagentRow";
import { SubagentStatusDot } from "./SubagentStatusDot";
import { ThreadContextDivider } from "./thread-context-divider";
import { resolveSubagentRowPresentation, type SubagentRowTone } from "./threadAgentsPresentation";
import { keyedItems } from "./threadWorkItemInspector.logic";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { WorkLogBlock, WorkLogIconSlot, WorkLogPressable } from "./work-log-layout";

const THREAD_READ_STATUSES = ["inProgress", "completed", "failed", "declined", "stopped"] as const;
type ThreadReadStatus = (typeof THREAD_READ_STATUSES)[number];

const NOTIFICATION_OUTCOME_LABEL: Record<OrchestrationV2Notification["outcome"], string> = {
  completed: msg("Finished", { $context: "subagent task outcome" }),
  failed: msg("Failed", { $context: "subagent task outcome" }),
  cancelled: msg("Stopped", { $context: "subagent task outcome" }),
  updated: msg("Updated", { $context: "subagent task outcome" }),
  unknown: msg("Finished", { $context: "subagent task outcome" }),
};

const NOTIFICATION_OUTCOME_TONE: Record<OrchestrationV2Notification["outcome"], SubagentRowTone> = {
  completed: "completed",
  failed: "failed",
  cancelled: "stopped",
  updated: "working",
  unknown: "completed",
};

export function ThreadReferenceLink(props: {
  readonly environmentId: EnvironmentId;
  readonly reference: OrchestrationV2ThreadReference;
}) {
  const openLinkedThread = useOpenLinkedThread();
  const targetEnvironmentId = props.reference.environmentId ?? props.environmentId;
  const label = props.reference.title?.trim() || String(props.reference.threadId);
  return (
    <Text
      accessibilityRole="link"
      onPress={() =>
        openLinkedThread({
          environmentId: String(targetEnvironmentId),
          threadId: String(props.reference.threadId),
        })
      }
      className="font-t3-medium text-sm text-foreground underline"
    >
      {label}
    </Text>
  );
}

export function ThreadForkRow(props: {
  readonly environmentId: EnvironmentId;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly iconColor: ColorValue;
}) {
  const gt = useGT();
  const openLinkedThread = useOpenLinkedThread();
  const { item } = props.projectedItem;
  if (item.type !== "fork") return null;
  const fromRun = item.source.type === "run";
  const relatedThreadId = fromRun ? item.source.threadId : item.targetThreadId;
  const actionLabel = fromRun ? gt("Open source conversation") : gt("Open fork");
  return (
    <ThreadContextDivider
      label={fromRun ? gt("Forked from conversation") : gt("Conversation fork")}
      icon="arrow.triangle.branch"
      iconColor={props.iconColor}
    >
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={actionLabel}
        hitSlop={6}
        onPress={() =>
          openLinkedThread({
            environmentId: String(props.environmentId),
            threadId: String(relatedThreadId),
          })
        }
        className="active:opacity-70"
      >
        <Text className="font-t3-medium text-xs text-primary">{actionLabel}</Text>
      </Pressable>
    </ThreadContextDivider>
  );
}

export function ThreadCreatedRow(props: {
  readonly environmentId: EnvironmentId;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly resourceSummary?: boolean | undefined;
  readonly iconColor: ColorValue;
  readonly continuesWorkLog?: boolean | undefined;
}) {
  const gt = useGT();
  const openLinkedThread = useOpenLinkedThread();
  const { item } = props.projectedItem;
  if (item.type !== "thread_created") return null;
  const open = () =>
    openLinkedThread({
      environmentId: String(props.environmentId),
      threadId: String(item.targetThreadId),
    });
  const accessibilityLabel =
    item.title != null ? gt("Open {title}", { title: item.title }) : gt("Open created thread");

  if (props.resourceSummary) {
    return (
      <View className="mb-2 flex-row items-center gap-3 rounded-2xl border border-border bg-card p-3">
        <View className="h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-subtle">
          <SymbolView
            name={{ ios: "bubble.left", android: "chat_bubble" }}
            size={16}
            tintColor={props.iconColor}
            type="monochrome"
          />
        </View>
        <Text numberOfLines={1} className="min-w-0 flex-1 font-t3-medium text-sm text-foreground">
          {item.title ?? gt("Created thread")}
        </Text>
        <Button
          label={gt("Open chat")}
          accessibilityLabel={accessibilityLabel}
          size="compact"
          tone="secondary"
          onPress={open}
        />
      </View>
    );
  }

  return (
    <WorkLogBlock continues={props.continuesWorkLog}>
      <WorkLogPressable
        accessibilityRole="link"
        accessibilityLabel={accessibilityLabel}
        onPress={open}
      >
        <WorkLogIconSlot>
          <T3Wordmark height={10} color={props.iconColor} />
        </WorkLogIconSlot>
        <Text numberOfLines={1} className="min-w-0 flex-1 text-sm text-foreground-muted">
          {item.title ? (
            <T>
              Created thread · <Var>{item.title}</Var>
            </T>
          ) : (
            <T>Created thread</T>
          )}
        </Text>
        <Text className="shrink-0 font-t3-medium text-sm text-primary">
          <T>Open chat</T>
        </Text>
      </WorkLogPressable>
    </WorkLogBlock>
  );
}

export function ThreadRunInterruptRow(props: {
  readonly environmentId: EnvironmentId;
  readonly activity: ThreadFeedActivity;
  readonly iconColor: ColorValue;
  readonly continuesWorkLog?: boolean | undefined;
  readonly retryAction?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const { item } = props.activity.projectedItem;
  if (item.type !== "run_interrupt_result") return null;
  const reason = item.message ? runStopReasonLabel(item.message, m) : null;
  return (
    <WorkLogBlock continues={props.continuesWorkLog}>
      <View className="flex-row items-center gap-1.5 px-1 py-1">
        <WorkLogIconSlot>
          <SymbolView name="stop.fill" size={14} tintColor={props.iconColor} type="monochrome" />
        </WorkLogIconSlot>
        <Text className="min-w-0 flex-1 text-sm text-foreground-muted">
          {gt("Run interrupted")}
          {reason ? ` ${reason}` : ""}
          {props.activity.stoppedBy ? (
            <>
              {" "}
              <ThreadReferenceLink
                environmentId={props.environmentId}
                reference={props.activity.stoppedBy}
              />
            </>
          ) : null}
        </Text>
        {props.retryAction}
      </View>
    </WorkLogBlock>
  );
}

function SubagentNotificationContent(props: {
  readonly parentRef: ScopedThreadRef;
  readonly childThreadId: ThreadId;
  readonly agent: OrchestrationV2Subagent;
  readonly outcome: OrchestrationV2Notification["outcome"];
  readonly createdAt: string;
}) {
  const m = useMessages();
  const openLinkedThread = useOpenLinkedThread();
  const provider = useSubagentProvider(props.parentRef.environmentId, props.agent);
  const resumed = subagentResumedSince(props.agent, props.createdAt);
  const presentation = resolveSubagentRowPresentation(props.agent, false, m);
  const title = presentation.title;
  const statusLabel = resumed
    ? presentation.statusLabel
    : m(NOTIFICATION_OUTCOME_LABEL[props.outcome]);
  const tone = resumed ? presentation.tone : NOTIFICATION_OUTCOME_TONE[props.outcome];

  return (
    <WorkLogPressable
      accessibilityRole="link"
      accessibilityLabel={`${title}, ${statusLabel}`}
      onPress={() =>
        openLinkedThread({
          environmentId: String(props.parentRef.environmentId),
          threadId: String(props.childThreadId),
        })
      }
    >
      <WorkLogIconSlot>
        <SubagentProviderMark provider={provider} size={16} />
      </WorkLogIconSlot>
      <Text numberOfLines={1} className="min-w-0 flex-1 font-t3-medium text-sm text-foreground">
        {title}
      </Text>
      <Text className="shrink-0 text-xs text-foreground-muted">{statusLabel}</Text>
      <SubagentStatusDot tone={tone} placement="sheet" />
    </WorkLogPressable>
  );
}

export function SubagentNotificationRow(props: {
  readonly parentRef: ScopedThreadRef;
  readonly childThreadId: ThreadId;
  readonly taskIds?: ReadonlyArray<NodeId> | undefined;
  readonly outcome: OrchestrationV2Notification["outcome"];
  readonly createdAt: string;
  readonly fallback: ReactNode;
}) {
  const agent = useAtomValue(
    environmentThreadDetails.threadAtom(props.parentRef),
    (thread) =>
      thread?.projection.subagents.find((candidate) =>
        props.taskIds === undefined
          ? candidate.childThreadId === props.childThreadId
          : props.taskIds.includes(candidate.id),
      ) ?? null,
  );
  if (agent === null) return props.fallback;
  return (
    <SubagentNotificationContent
      parentRef={props.parentRef}
      childThreadId={props.childThreadId}
      agent={agent}
      outcome={props.outcome}
      createdAt={props.createdAt}
    />
  );
}

function resolveThreadReadStatus(
  label: string,
  row: ThreadFeedActivity,
  resolve: MessageResolver,
): ThreadReadStatus | null {
  const payload = row.workEntry.structuredPayload;
  if (payload?.type !== "dynamic_tool") return null;
  if (t3ToolResultIndicatesFailure(payload.output)) return "failed";
  for (const resolver of [resolve, undefined]) {
    for (const status of THREAD_READ_STATUSES) {
      const presentation = resolveWorkEntryToolPresentation(
        { ...row.workEntry, toolLifecycleStatus: status },
        undefined,
        resolver,
      );
      if (presentation?.displayName === label) return status;
    }
  }
  return null;
}

export function useThreadReadTarget(row: ThreadFeedActivity, environmentId: EnvironmentId) {
  const rawThreadId = threadReadTargetId(row.workEntry);
  const threadId = rawThreadId === null ? null : ThreadId.make(rawThreadId);
  const title = useQuietThreadShellSelector(
    threadId ? scopeThreadRef(environmentId, threadId) : null,
    threadReadTargetTitle,
  );
  return threadId && title ? { threadId, title } : null;
}

export function ThreadReadWorkLabel(props: {
  readonly label: string;
  readonly row: ThreadFeedActivity;
  readonly environmentId: EnvironmentId;
  readonly target: { readonly threadId: ThreadId; readonly title: string };
  readonly fallback: ReactNode;
}) {
  const m = useMessages();
  const openLinkedThread = useOpenLinkedThread();
  const status = resolveThreadReadStatus(props.label, props.row, m);
  if (status === null) return props.fallback;
  const open = () =>
    openLinkedThread({
      environmentId: String(props.environmentId),
      threadId: String(props.target.threadId),
    });
  const titleLink = (
    <Text accessibilityRole="link" onPress={open} className="text-foreground underline">
      {props.target.title}
    </Text>
  );
  return (
    <Text numberOfLines={1} className="min-w-0 flex-1 text-sm text-foreground-muted">
      {status === "completed" ? (
        <T>
          Read thread “<Var>{titleLink}</Var>”
        </T>
      ) : status === "failed" ? (
        <T>
          Failed to read thread “<Var>{titleLink}</Var>”
        </T>
      ) : status === "declined" ? (
        <T>
          Declined to read thread “<Var>{titleLink}</Var>”
        </T>
      ) : status === "stopped" ? (
        <T>
          Stopped reading thread “<Var>{titleLink}</Var>”
        </T>
      ) : (
        <T>
          Reading thread “<Var>{titleLink}</Var>”
        </T>
      )}
    </Text>
  );
}

export function NotificationLinkedLabel(props: {
  readonly text: string;
  readonly environmentId: EnvironmentId;
  readonly item: OrchestrationV2TurnItem;
  readonly fallback: ReactNode;
}) {
  const threads = props.item.type === "notification" ? (props.item.threads ?? []) : [];
  if (threads.length === 0) return props.fallback;
  const { parts, unnamed } = splitThreadNames(props.text, threads);
  if (parts.length <= 1 && unnamed.length === 0) return props.fallback;
  const keyedParts = keyedItems(parts, (part) =>
    typeof part === "string" ? `text:${part}` : `ref:${part.environmentId ?? ""}:${part.threadId}`,
  );
  return (
    <Text className="min-w-0 flex-1 text-sm text-foreground-muted">
      {keyedParts.map(({ key, item: part }) =>
        typeof part === "string" ? (
          part
        ) : (
          <ThreadReferenceLink key={key} environmentId={props.environmentId} reference={part} />
        ),
      )}
      {unnamed.map((reference) => (
        <Text key={`${reference.environmentId ?? ""}:${reference.threadId}`}>
          {" "}
          <ThreadReferenceLink environmentId={props.environmentId} reference={reference} />
        </Text>
      ))}
    </Text>
  );
}

export function notificationSubagentProps(item: OrchestrationV2TurnItem) {
  if (item.type !== "notification") return null;
  const childThreadId = notificationChildThreadId(item.source);
  if (childThreadId === undefined) return null;
  return {
    parentThreadId: item.threadId,
    childThreadId,
    taskIds: item.source.kind === "delegated_task" ? item.source.taskIds : undefined,
    outcome: item.outcome,
  };
}
