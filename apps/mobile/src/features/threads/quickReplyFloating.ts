import {
  QUICK_REPLY_BUTTON_MARGIN,
  QUICK_REPLY_DRAG_SLOP,
  type QuickReplyFloatingPosition,
  clampQuickReplyFloatingPoint,
  resolveQuickReplyFloatingPoint,
  toQuickReplyFloatingPosition,
} from "@t3tools/client-runtime/state/quick-replies";
import { useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { useWindowDimensions, type LayoutChangeEvent } from "react-native";
import { Gesture } from "react-native-gesture-handler";
import { useKeyboardState, useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { useAnimatedStyle, useSharedValue, type SharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useComposerBottomInset } from "../../components/ComposerSurface";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { quickReplies } from "../../state/quickReplies";
import { useWorkspaceContentWidth } from "../layout/workspace-content-width";

const BUTTON_SIZE = 44;

export interface QuickReplyRestingPlacement {
  readonly insets: { readonly left: number; readonly right: number; readonly bottom: number };
  readonly overlayHeight: SharedValue<number>;
}

interface LauncherGeometry {
  readonly position: QuickReplyFloatingPosition | null;
  readonly containerWidth: number;
  readonly containerHeight: number;
  readonly topInset: number;
  readonly leftInset: number;
  readonly rightInset: number;
  readonly bottomSafeInset: number;
  readonly restingBottomInset: number;
  readonly composerBottomInset: number;
  readonly keyboardHeight: number;
}

function resolveQuickReplyStart(geometry: LauncherGeometry, visibleWidth: number, overlay: number) {
  const button = { width: BUTTON_SIZE, height: BUTTON_SIZE };
  const container = { width: visibleWidth, height: geometry.containerHeight };
  const insets = {
    top: geometry.topInset,
    right: geometry.rightInset,
    bottom: Math.max(geometry.bottomSafeInset, geometry.keyboardHeight),
    left: geometry.leftInset,
  };
  if (geometry.position !== null) {
    return {
      container,
      button,
      insets,
      point: resolveQuickReplyFloatingPoint(geometry.position, container, button, insets),
    };
  }
  const lift = Math.max(0, geometry.keyboardHeight - geometry.composerBottomInset);
  const raw = {
    left: visibleWidth - geometry.rightInset - BUTTON_SIZE - QUICK_REPLY_BUTTON_MARGIN,
    top: geometry.containerHeight - geometry.restingBottomInset - lift - overlay - BUTTON_SIZE,
  };
  return {
    container,
    button,
    insets,
    point: clampQuickReplyFloatingPoint(raw, container, button, insets),
  };
}

interface FloatingMotionParams {
  readonly geometry: LauncherGeometry;
  readonly overlayHeight: SharedValue<number> | null;
  readonly workspaceWidth: SharedValue<number> | null;
  readonly dragging: SharedValue<boolean>;
  readonly dragPoint: SharedValue<{ readonly left: number; readonly top: number }>;
}

function useQuickReplyFloatingStyle(
  params: FloatingMotionParams & { readonly keyboardTranslation: SharedValue<number> },
) {
  const {
    geometry: g,
    overlayHeight,
    workspaceWidth,
    keyboardTranslation,
    dragging,
    dragPoint,
  } = params;
  const margin = QUICK_REPLY_BUTTON_MARGIN;
  const size = BUTTON_SIZE;
  return useAnimatedStyle(() => {
    if (dragging.get()) {
      const point = dragPoint.get();
      return { position: "absolute", left: point.left, top: point.top };
    }
    const visibleWidth = workspaceWidth ? workspaceWidth.get() : g.containerWidth;
    const liveKeyboard = Math.max(0, -keyboardTranslation.get());
    const minLeft = g.leftInset + margin;
    const maxLeft = Math.max(minLeft, visibleWidth - g.rightInset - size - margin);
    const minTop = g.topInset + margin;
    const maxTop = Math.max(
      minTop,
      g.containerHeight - Math.max(g.bottomSafeInset, liveKeyboard) - size - margin,
    );
    const overlay = overlayHeight ? overlayHeight.get() : 64;
    const lift = Math.max(0, liveKeyboard - g.composerBottomInset);
    const rawLeft =
      g.position === null
        ? visibleWidth - g.rightInset - size - margin
        : g.position.horizontal === "right"
          ? visibleWidth - size - g.position.x
          : g.position.x;
    const rawTop =
      g.position === null
        ? g.containerHeight - g.restingBottomInset - lift - overlay - size
        : g.position.vertical === "bottom"
          ? g.containerHeight - size - g.position.y
          : g.position.y;
    return {
      position: "absolute",
      left: Math.max(minLeft, Math.min(maxLeft, Math.round(rawLeft))),
      top: Math.max(minTop, Math.min(maxTop, Math.round(rawTop))),
    };
  });
}

function buildPanGesture(handlers: {
  readonly onStart: () => void;
  readonly onUpdate: (tx: number, ty: number) => void;
  readonly onEnd: (tx: number, ty: number, cancelled: boolean) => void;
}) {
  return Gesture.Pan()
    .minDistance(QUICK_REPLY_DRAG_SLOP)
    .shouldCancelWhenOutside(false)
    .runOnJS(true)
    .onStart(() => handlers.onStart())
    .onUpdate((event) => handlers.onUpdate(event.translationX, event.translationY))
    .onFinalize((event, success) =>
      handlers.onEnd(event.translationX, event.translationY, !success),
    );
}

function useQuickReplyPanGesture(
  params: FloatingMotionParams & {
    readonly onDragStart: () => void;
    readonly onCommitted: () => void;
  },
) {
  const gestured = useRef(false);
  const startRef = useRef<ReturnType<typeof resolveQuickReplyStart> | null>(null);
  const onStart = useEffectEvent(() => {
    gestured.current = true;
    params.onDragStart();
    const visibleWidth = params.workspaceWidth
      ? params.workspaceWidth.get()
      : params.geometry.containerWidth;
    const overlay = params.overlayHeight ? params.overlayHeight.get() : 64;
    const start = resolveQuickReplyStart(params.geometry, visibleWidth, overlay);
    startRef.current = start;
    params.dragPoint.set(start.point);
    params.dragging.set(true);
  });
  const onUpdate = useEffectEvent((tx: number, ty: number) => {
    const start = startRef.current;
    if (!start) return;
    const point = { left: start.point.left + tx, top: start.point.top + ty };
    params.dragPoint.set(
      clampQuickReplyFloatingPoint(point, start.container, start.button, start.insets),
    );
  });
  const onEnd = useEffectEvent((tx: number, ty: number, cancelled: boolean) => {
    const start = startRef.current;
    startRef.current = null;
    params.dragging.set(false);
    if (!start || cancelled) return;
    const point = { left: start.point.left + tx, top: start.point.top + ty };
    quickReplies.setPosition(
      toQuickReplyFloatingPosition(point, start.container, start.button, start.insets),
    );
    params.onCommitted();
  });
  const [gesture] = useState(() => buildPanGesture({ onStart, onUpdate, onEnd }));
  return {
    gesture,
    resetTap: () => {
      gestured.current = false;
    },
    isTapSuppressed: (id: number | undefined) => typeof id === "number" && gestured.current,
  };
}

export function useQuickReplyFloating(params: {
  readonly resting: QuickReplyRestingPlacement | undefined;
  readonly onDragStart: () => void;
  readonly onLayoutNotify: () => void;
}) {
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);
  const windowSize = useWindowDimensions();
  const safeInsets = useSafeAreaInsets();
  const topInset = useBarOverlap();
  const composerBottomInset = useComposerBottomInset();
  const workspaceWidth = useWorkspaceContentWidth();
  const { height: keyboardTranslation } = useReanimatedKeyboardAnimation();
  const keyboardHeight = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const position = useSyncExternalStore(quickReplies.subscribePosition, quickReplies.position);
  const dragging = useSharedValue(false);
  const dragPoint = useSharedValue({ left: 0, top: 0 });
  const container = measured ?? windowSize;
  const geometry: LauncherGeometry = {
    position,
    containerWidth: container.width,
    containerHeight: container.height,
    topInset,
    leftInset: Math.max(safeInsets.left, params.resting?.insets.left ?? 0),
    rightInset: Math.max(safeInsets.right, params.resting?.insets.right ?? 0),
    bottomSafeInset: Math.max(safeInsets.bottom, params.resting?.insets.bottom ?? 0),
    restingBottomInset: params.resting?.insets.bottom ?? 0,
    composerBottomInset,
    keyboardHeight,
  };
  const overlayHeight = params.resting?.overlayHeight ?? null;
  const state = { overlayHeight, workspaceWidth, dragging, dragPoint };
  const buttonStyle = useQuickReplyFloatingStyle({ geometry, keyboardTranslation, ...state });
  const pan = useQuickReplyPanGesture({
    geometry,
    ...state,
    onDragStart: params.onDragStart,
    onCommitted: params.onLayoutNotify,
  });
  const handleContainerLayout = (event: LayoutChangeEvent) => {
    params.onLayoutNotify();
    const layout = event?.nativeEvent?.layout;
    if (!layout || layout.width <= 0 || layout.height <= 0) return;
    setMeasured((prev) =>
      prev && Math.abs(prev.width - layout.width) < 1 && Math.abs(prev.height - layout.height) < 1
        ? prev
        : { width: layout.width, height: layout.height },
    );
  };
  return { buttonStyle, pan, handleContainerLayout };
}
