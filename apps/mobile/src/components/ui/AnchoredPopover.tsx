import { use, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import {
  AccessibilityInfo,
  findNodeHandle,
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
  type LayoutRectangle,
  type ViewInstance,
} from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useGT } from "gt-react-native";
import { useHardwareBack } from "../../lib/backHandler";
import { derivePopoverPlacement } from "../../lib/popover-placement";
import type { VerticalHinge } from "../../lib/layout";
import { WindowHingeContext } from "../../native/window-hinge-context";
import { AppText } from "./AppText";
import { IconButton } from "./IconButton";
import { OverlayPortal } from "./OverlayPortal";

type Frame = {
  readonly overlay: LayoutRectangle;
  readonly anchor: LayoutRectangle;
  readonly layout: string;
};
type PopoverProps = {
  readonly anchor: ViewInstance;
  readonly remeasureRef?: Ref<() => void>;
  readonly title: string;
  readonly modal?: boolean;
  readonly onClose: () => void;
  readonly children: ReactNode;
};

function focusAccessibility(view: ViewInstance | null) {
  if (!view) return false;
  const tag = findNodeHandle(view);
  if (typeof tag !== "number") return false;
  AccessibilityInfo.setAccessibilityFocus(tag);
  return true;
}

function useAnchorFrame(anchor: ViewInstance, layout: string) {
  const overlayRef = useRef<ViewInstance>(null);
  const measurement = useRef(0);
  const [frame, setFrame] = useState<Frame | null>(null);
  const measure = () => {
    const view = overlayRef.current;
    if (!view) return;
    const version = ++measurement.current;
    view.measureInWindow((x, y, width, height) => {
      anchor.measureInWindow((ax, ay, aw, ah) => {
        if (overlayRef.current !== view || version !== measurement.current) return;
        setFrame({
          overlay: { x, y, width, height },
          anchor: { x: ax, y: ay, width: aw, height: ah },
          layout,
        });
      });
    });
  };
  return { overlayRef, frame, measure };
}

function PopoverContent(props: Omit<PopoverProps, "anchor">) {
  const gt = useGT();
  const contentRef = useRef<ViewInstance>(null);
  const focused = useRef(false);
  const focusContent = () => {
    if (!focused.current) focused.current = focusAccessibility(contentRef.current);
  };
  return (
    <ScrollView
      bounces={false}
      keyboardShouldPersistTaps="always"
      showsVerticalScrollIndicator={false}
      style={{ flexShrink: 1 }}
    >
      <View className="flex-row items-start pl-4">
        <AppText
          accessibilityRole="header"
          className="min-w-0 flex-1 py-3 font-t3-medium"
          textRole="body"
        >
          {props.title}
        </AppText>
        <IconButton
          icon="xmark"
          accessibilityLabel={gt("Close", { $context: "verb, closes a popover" })}
          onPress={props.onClose}
        />
      </View>
      <View
        ref={contentRef}
        accessible={props.modal}
        onLayout={props.modal ? focusContent : undefined}
        className="gap-3 px-4 pb-4"
      >
        {props.children}
      </View>
    </ScrollView>
  );
}

function PositionedPopover(
  props: PopoverProps & {
    readonly frame: Frame;
    readonly onLayout: () => void;
    readonly hinge: VerticalHinge | null;
  },
) {
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const placement = derivePopoverPlacement({
    ...props.frame,
    insets,
    keyboardHeight,
    hinge: props.hinge,
  });
  return (
    <View
      pointerEvents="box-none"
      className="absolute"
      style={placement.area}
      onLayout={props.onLayout}
    >
      <View
        className="absolute overflow-hidden rounded-2xl bg-card shadow-md"
        style={placement.panel}
      >
        <PopoverContent modal={props.modal} title={props.title} onClose={props.onClose}>
          {props.children}
        </PopoverContent>
      </View>
    </View>
  );
}

export function AnchoredPopover(props: PopoverProps) {
  const modal = props.modal ?? true;
  const hinge = use(WindowHingeContext);
  const { width, height, fontScale } = useWindowDimensions();
  const layout = `${width}:${height}:${fontScale}`;
  const { overlayRef, frame, measure } = useAnchorFrame(props.anchor, layout);
  useImperativeHandle(props.remeasureRef, () => measure, [measure]);
  const dismiss = () => {
    props.onClose();
    focusAccessibility(props.anchor);
  };
  useHardwareBack(true, () => {
    dismiss();
    return true;
  });
  return (
    <OverlayPortal modal={modal}>
      <View
        key={layout}
        ref={overlayRef}
        collapsable={false}
        className="absolute inset-0"
        onLayout={measure}
        pointerEvents="box-none"
        accessibilityViewIsModal={modal}
        onAccessibilityEscape={dismiss}
      >
        {modal && <Pressable accessible={false} className="absolute inset-0" onPress={dismiss} />}
        {frame?.layout === layout ? (
          <PositionedPopover
            {...props}
            modal={modal}
            frame={frame}
            onClose={dismiss}
            onLayout={measure}
            hinge={hinge}
          />
        ) : null}
      </View>
    </OverlayPortal>
  );
}
