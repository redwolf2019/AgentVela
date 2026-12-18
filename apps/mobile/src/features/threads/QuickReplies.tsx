import { useStableCallback } from "../../lib/useStableCallback";
import { useIsFocused } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import {
  type QuickReplyPanel,
  openQuickReplyPanel,
  quickReplyFailure,
} from "@t3tools/client-runtime/state/quick-replies";
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { QUICK_REPLY_LENGTH, type EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState, useSyncExternalStore, type Ref } from "react";
import { Pressable, View, type ViewInstance } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AnchoredPopover } from "../../components/ui/AnchoredPopover";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { quickReplies } from "../../state/quickReplies";
import { useQuickReplyFloating, type QuickReplyRestingPlacement } from "./quickReplyFloating";

// Only what the launcher reads: importing the screen's props type would close an import cycle.
interface QuickReplyScreen {
  environmentId: EnvironmentId;
  draftMode?: object;
  canOperateThread: boolean;
  connectionStateLabel: EnvironmentConnectionPhase;
  queuedRunEdit: object | null;
  activePendingApproval: object | null;
  activePendingUserInput: object | null;
  onSendMessage: (
    followUp: undefined,
    beforeDispatch: undefined,
    onWillEnqueue: undefined,
    quickText: string,
  ) => Promise<unknown>;
}

interface Props {
  environmentId: EnvironmentId;
  disabledReason: string | null;
  send(text: string): Promise<boolean>;
  resting?: QuickReplyRestingPlacement;
}
export function SaveQuickReply({
  environmentId,
  text,
}: {
  environmentId: EnvironmentId;
  text: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const canWrite = useAtomValue(quickReplies.permissionAtom(environmentId));
  const [saved, setSaved] = useState(false);
  if (!canWrite || !text.trim()) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Save as quick reply")}
      hitSlop={6}
      className="size-8 items-center justify-center"
      onPress={async () => {
        if (text.length > QUICK_REPLY_LENGTH) {
          Dialog.alert(
            gt("Quick replies"),
            gt("This message is too long to save as a quick reply."),
          );
          return;
        }
        try {
          await quickReplies.change(environmentId, { _tag: "add", text });
          setSaved(true);
        } catch (error) {
          Dialog.alert(gt("Quick replies"), quickReplyFailure(error, m));
        }
      }}
    >
      <SymbolView
        name={saved ? "star.fill" : "star"}
        size={16}
        tintColorClassName="accent-foreground-muted"
      />
    </Pressable>
  );
}
export function QuickRepliesButton({
  screen,
  hidden,
  resting,
}: {
  screen: QuickReplyScreen;
  hidden: boolean;
  resting?: QuickReplyRestingPlacement;
}) {
  const gt = useGT();
  const focused = useIsFocused();
  if (!focused || screen.draftMode || hidden) return null;
  const disabledReason = !screen.canOperateThread
    ? gt("This connection cannot change threads.")
    : screen.connectionStateLabel !== "connected"
      ? gt("Not connected")
      : screen.queuedRunEdit || screen.activePendingApproval || screen.activePendingUserInput
        ? gt("Sending is unavailable right now.")
        : null;
  const send = async (text: string) =>
    (await screen.onSendMessage(undefined, undefined, undefined, text)) !== null;
  return (
    <QuickReplyLauncher
      environmentId={screen.environmentId}
      disabledReason={disabledReason}
      send={send}
      {...(resting ? { resting } : {})}
    />
  );
}

function QuickReplyLauncher(props: Props) {
  const gt = useGT();
  const [anchor, setAnchor] = useState<ViewInstance | null>(null);
  const [open, setOpen] = useState(false);
  const remeasure = useRef<() => void>(null);
  const { buttonStyle, pan, handleContainerLayout } = useQuickReplyFloating({
    resting: props.resting,
    onDragStart: () => setOpen(false),
    onLayoutNotify: () => remeasure.current?.(),
  });

  return (
    <View
      pointerEvents="box-none"
      className="absolute inset-0 z-[25]"
      onLayout={handleContainerLayout}
    >
      <Animated.View style={buttonStyle} onLayout={() => remeasure.current?.()}>
        <GestureDetector gesture={pan.gesture}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Quick replies")}
            ref={setAnchor}
            accessibilityState={{ expanded: open }}
            onTouchStart={pan.resetTap}
            onPress={(event) => {
              if (pan.isTapSuppressed(event?.nativeEvent?.identifier)) return;
              setOpen((current) => !current);
            }}
            className="size-11 items-center justify-center rounded-full border border-border bg-sheet"
          >
            <SymbolView name="text.bubble" size={18} tintColorClassName="accent-foreground" />
          </Pressable>
        </GestureDetector>
      </Animated.View>
      {open && anchor && (
        <ReplyPopover
          {...props}
          anchor={anchor}
          remeasureRef={remeasure}
          close={() => setOpen(false)}
        />
      )}
    </View>
  );
}
function ReplyPopover(
  props: Props & { anchor: ViewInstance; remeasureRef: Ref<() => void>; close(): void },
) {
  const gt = useGT(),
    m = useMessages();
  const canWrite = useAtomValue(quickReplies.permissionAtom(props.environmentId));
  const [panel] = useState(() => openQuickReplyPanel(quickReplies, props.environmentId, m));
  const view = useSyncExternalStore(panel.subscribe, panel.snapshot);

  return (
    <AnchoredPopover
      modal={false}
      anchor={props.anchor}
      remeasureRef={props.remeasureRef}
      title={gt("Quick replies")}
      onClose={props.close}
    >
      {view.description(m) ? <Text>{view.description(m)}</Text> : null}
      {view.code ? (
        <Text selectable className="font-mono text-lg">
          {view.code}
        </Text>
      ) : null}
      <ReplyRows {...props} panel={panel} view={view} canWrite={canWrite} />
      <ReplyForm panel={panel} view={view} />
      {view.notice || view.busy ? (
        <Text accessibilityLiveRegion="polite">{view.busy ? gt("Loading…") : view.notice}</Text>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        {view.controls(m, canWrite).map((c) => (
          <Button
            key={c.label}
            label={c.label}
            size="compact"
            disabled={view.busy || c.disabled === true}
            onPress={c.activate}
          />
        ))}
      </View>
    </AnchoredPopover>
  );
}

type PanelProps = { panel: QuickReplyPanel; view: ReturnType<QuickReplyPanel["snapshot"]> };
function ReplyRows(props: Props & PanelProps & { close(): void; canWrite: boolean }) {
  const { panel, view, canWrite } = props;
  const m = useMessages();
  const gt = useGT();
  const deliver = useStableCallback(
    async (text: string) => !props.disabledReason && props.send(text),
  );
  return (
    <>
      {view.page === "list" && (
        <>
          {props.disabledReason && <Text>{props.disabledReason}</Text>}
          {view.list?.replies.map((r) => (
            <View key={r.id} className="flex-row items-center gap-2">
              <Pressable
                accessibilityRole="button"
                disabled={view.busy || !!props.disabledReason}
                accessibilityState={{ disabled: view.busy || !!props.disabledReason }}
                className="min-h-11 flex-1 justify-center"
                onPress={() => void panel.send(r, deliver, props.close, m)}
              >
                <Text numberOfLines={2}>{r.text}</Text>
              </Pressable>
              {canWrite && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Reply options")}
                  className="size-11 items-center justify-center"
                  disabled={view.busy}
                  onPress={() => panel.options(r)}
                >
                  <SymbolView name="ellipsis" size={18} tintColorClassName="accent-foreground" />
                </Pressable>
              )}
            </View>
          ))}
        </>
      )}
    </>
  );
}
function ReplyForm({ panel, view }: PanelProps) {
  const gt = useGT();
  const field = view.page === "edit" ? gt("Reply text") : gt("Pairing code");
  return (
    <>
      {view.page === "devices" &&
        view.list?.devices.map((d) => (
          <View key={d.id} className="flex-row items-center justify-between">
            <Text>
              {d.id.slice(0, 8)} {d.current && gt("This device")}
            </Text>
            {!d.current && (
              <Button
                label={gt("Remove device")}
                size="compact"
                disabled={view.busy}
                onPress={() => panel.unlink(d.id)}
              />
            )}
          </View>
        ))}
      {["edit", "request", "confirm"].includes(view.page) && (
        <View className="gap-1">
          <Text>{field}</Text>
          <AppTextInput
            accessibilityLabel={field}
            multiline={view.page === "edit"}
            editable={!view.busy}
            maxLength={view.page === "edit" ? QUICK_REPLY_LENGTH : 32}
            value={view.text}
            onChangeText={(v) => panel.input(v)}
            className="min-h-12 rounded-lg border border-border p-2"
          />
        </View>
      )}
    </>
  );
}
