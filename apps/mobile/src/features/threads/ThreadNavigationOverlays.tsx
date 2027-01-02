import { useAtomValue } from "@effect/atom-react";
import type { TaskListPlan } from "@t3tools/client-runtime/work-log/todo-list";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { HeaderHeightContext } from "@react-navigation/elements";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { use, useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Sheet } from "../../components/ui/Sheet";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { environmentThreadDetails } from "../../state/threads";
import { useQuietVisibleTurnItems } from "../../state/use-thread-detail";
import { TaskStepRow } from "./ThreadTasksCard";
import { requestThreadMessageJump } from "./threadMessageJump";
import {
  cycleMatchIndex,
  extractThreadTurns,
  findThreadMessageMatches,
} from "./threadNavigation.logic";
import { useMessageTimeFormatter } from "./useMessageTimeFormatter";

export type ThreadNavigationOverlayKind = "find" | "turns" | "tasks";

function ThreadFindBar(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const headerHeight = use(HeaderHeightContext) ?? 0;
  const insets = useSafeAreaInsets();
  const topOffset = headerHeight > 0 ? headerHeight : insets.top + 56;
  const rows = useAtomValue(environmentThreadDetails.visibleTurnItemsAtom(props.threadRef));
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const matches = findThreadMessageMatches(rows, query);
  const clampedIndex = matches.length === 0 ? -1 : Math.min(activeIndex, matches.length - 1);
  const threadKey = scopedThreadKey(props.threadRef.environmentId, props.threadRef.threadId);

  const jumpTo = (index: number, list = matches) => {
    const match = list[index];
    if (!match) return;
    setActiveIndex(index);
    requestThreadMessageJump(threadKey, match.messageId);
  };

  const handleChangeQuery = (next: string) => {
    setQuery(next);
    const nextMatches = findThreadMessageMatches(rows, next);
    if (nextMatches.length > 0) jumpTo(0, nextMatches);
    else setActiveIndex(0);
  };

  const step = (direction: 1 | -1) => {
    const next = cycleMatchIndex(clampedIndex, matches.length, direction);
    if (next < 0) return;
    void Haptics.selectionAsync();
    jumpTo(next);
  };

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: topOffset,
        zIndex: 20,
      }}
      className="px-3 pt-2"
    >
      <View className="flex-row items-center gap-1.5 rounded-2xl border border-border bg-card px-3 py-2 shadow-sm">
        <SymbolView
          name="magnifyingglass"
          size={15}
          tintColorClassName="accent-icon-subtle"
          type="monochrome"
        />
        <TextInput
          autoFocus
          value={query}
          onChangeText={handleChangeQuery}
          onSubmitEditing={() => step(1)}
          placeholder={gt("Find in thread…")}
          placeholderTextColorClassName="accent-foreground-muted"
          returnKeyType="search"
          clearButtonMode="while-editing"
          accessibilityLabel={gt("Find in thread")}
          className="min-w-0 flex-1 py-1 text-sm text-foreground"
        />
        {query.trim().length > 0 ? (
          <Text className="shrink-0 text-xs tabular-nums text-foreground-muted">
            {matches.length > 0 ? `${clampedIndex + 1}/${matches.length}` : "0/0"}
          </Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Previous match")}
          disabled={matches.length === 0}
          onPress={() => step(-1)}
          className="h-8 w-8 items-center justify-center rounded-full active:opacity-70 disabled:opacity-35"
        >
          <SymbolView
            name="chevron.up"
            size={15}
            tintColorClassName="accent-foreground"
            type="monochrome"
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Next match")}
          disabled={matches.length === 0}
          onPress={() => step(1)}
          className="h-8 w-8 items-center justify-center rounded-full active:opacity-70 disabled:opacity-35"
        >
          <SymbolView
            name="chevron.down"
            size={15}
            tintColorClassName="accent-foreground"
            type="monochrome"
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Close find")}
          onPress={props.onClose}
          className="h-8 w-8 items-center justify-center rounded-full active:opacity-70"
        >
          <SymbolView
            name="xmark"
            size={14}
            tintColorClassName="accent-icon-subtle"
            type="monochrome"
          />
        </Pressable>
      </View>
    </View>
  );
}

function ThreadTurnIndexSheet(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const rows = useQuietVisibleTurnItems(props.threadRef);
  const turns = extractThreadTurns(rows);
  const formatTime = useMessageTimeFormatter();
  const threadKey = scopedThreadKey(props.threadRef.environmentId, props.threadRef.threadId);

  return (
    <Sheet title={gt("Jump to turn")} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: 16, gap: 8 }}
      >
        {turns.length === 0 ? (
          <Text className="py-6 text-center text-sm text-foreground-muted">
            {gt("No turns yet.")}
          </Text>
        ) : (
          turns.map((turn) => (
            <Pressable
              key={turn.messageId}
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync();
                props.onClose();
                requestThreadMessageJump(threadKey, turn.messageId);
              }}
              className="flex-row items-start gap-2.5 rounded-xl border border-border/70 bg-card px-3 py-2.5 active:opacity-70"
            >
              <Text className="w-6 shrink-0 font-t3-medium text-xs tabular-nums text-foreground-muted">
                {turn.turnNumber}.
              </Text>
              <Text numberOfLines={2} className="min-w-0 flex-1 text-sm text-foreground">
                {turn.preview || gt("Prompt")}
              </Text>
              <Text className="shrink-0 text-2xs tabular-nums text-foreground-muted">
                {formatTime(turn.createdAt)}
              </Text>
            </Pressable>
          ))
        )}
      </ScrollView>
    </Sheet>
  );
}

function ThreadTasksSheet(props: { readonly plan: TaskListPlan; readonly onClose: () => void }) {
  const gt = useGT();
  const done = props.plan.steps.filter((step) => step.status === "completed").length;
  const total = props.plan.steps.length;
  return (
    <Sheet title={gt("Tasks ({done}/{total})", { done, total })} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingVertical: 12, gap: 4 }}
      >
        {props.plan.steps.map((step) => (
          <TaskStepRow key={step.id} step={step} />
        ))}
      </ScrollView>
    </Sheet>
  );
}

export function ThreadNavigationOverlays(props: {
  readonly kind: ThreadNavigationOverlayKind | null;
  readonly threadRef: ScopedThreadRef | null;
  readonly taskPlan: TaskListPlan | null;
  readonly onClose: () => void;
}) {
  if (props.kind === null || props.threadRef === null) return null;
  if (props.kind === "find") {
    return <ThreadFindBar threadRef={props.threadRef} onClose={props.onClose} />;
  }
  if (props.kind === "turns") {
    return <ThreadTurnIndexSheet threadRef={props.threadRef} onClose={props.onClose} />;
  }
  if (props.kind === "tasks" && props.taskPlan !== null) {
    return <ThreadTasksSheet plan={props.taskPlan} onClose={props.onClose} />;
  }
  return null;
}
