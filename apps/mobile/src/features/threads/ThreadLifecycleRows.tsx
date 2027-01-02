import { runStopReasonLabel } from "@t3tools/client-runtime/contract-labels";
import type { EnvironmentId, OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View, type ColorValue } from "react-native";

import { T3Wordmark } from "../../components/T3Wordmark";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import type { ThreadFeedActivity } from "../../lib/threadActivity";
import { ThreadContextDivider } from "./thread-context-divider";
import { ThreadReferenceLink } from "./ThreadWorkLinks";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { WorkLogBlock, WorkLogIconSlot, WorkLogPressable } from "./work-log-layout";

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
