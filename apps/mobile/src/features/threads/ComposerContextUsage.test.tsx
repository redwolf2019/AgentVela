import {
  act,
  useImperativeHandle,
  useLayoutEffect,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import {
  deriveContextWindowDisplay,
  deriveLatestContextWindowSnapshot,
} from "@t3tools/client-runtime/state/context-window";
import { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";

type PanEvent = { readonly translationX: number; readonly translationY: number };
type PanHandlers = {
  onStart?: () => void;
  onUpdate?: (event: PanEvent) => void;
  onFinalize?: (event: PanEvent, success: boolean) => void;
};
type StoredPosition = {
  readonly horizontal: "left" | "right";
  readonly x: number;
  readonly vertical: "top" | "bottom";
  readonly y: number;
} | null;

const state = vi.hoisted(() => ({
  keyboard: { isVisible: true, height: 300 },
  focused: true,
  back: null as (() => boolean) | null,
  radius: 27,
  pans: [] as PanHandlers[],
  position: null as StoredPosition,
  positionListeners: new Set<() => void>(),
}));
type NativeNode = {
  measureInWindow: (visit: (x: number, y: number, width: number, height: number) => void) => void;
};
type NativeProps = {
  children?: ReactNode;
  ref?: Ref<NativeNode>;
  onPress?: () => void;
  onLayout?: () => void;
  accessibilityLabel?: string;
  accessibilityState?: { expanded?: boolean };
  accessible?: boolean;
  importantForAccessibility?: string;
  accessibilityElementsHidden?: boolean;
  style?: { paddingHorizontal?: number };
};
const layoutHandlers = new WeakMap<Element, () => void>();
const node = {
  measureInWindow: (visit: (x: number, y: number, width: number, height: number) => void) =>
    visit(0, 0, 400, 800),
};

vi.mock("react-native", () => ({
  View: (props: NativeProps) => {
    useImperativeHandle(props.ref, () => node, []);
    useLayoutEffect(() => {
      props.onLayout?.();
    }, []);
    return (
      <div
        ref={(element) => {
          if (element && props.onLayout) layoutHandlers.set(element, props.onLayout);
        }}
        data-accessibility={props.importantForAccessibility}
        data-hidden={props.accessibilityElementsHidden || undefined}
      >
        {props.children}
      </div>
    );
  },
  Pressable: (props: NativeProps) => {
    useImperativeHandle(props.ref, () => node, []);
    return (
      <button
        type="button"
        aria-label={props.accessibilityLabel}
        aria-expanded={props.accessibilityState?.expanded}
        data-backdrop={props.accessible === false || undefined}
        style={{ paddingInline: props.style?.paddingHorizontal }}
        onClick={props.onPress}
      >
        {props.children}
      </button>
    );
  },
  ScrollView: (props: NativeProps) => <div>{props.children}</div>,
  AccessibilityInfo: { setAccessibilityFocus: () => {} },
  findNodeHandle: () => 1,
  useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 }),
}));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => state.focused }));
vi.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: { children?: ReactNode }) => children,
  Gesture: {
    Pan: () => {
      const handlers: PanHandlers = {};
      state.pans.push(handlers);
      const pan = {
        minDistance: () => pan,
        shouldCancelWhenOutside: () => pan,
        runOnJS: () => pan,
        onStart: (callback: PanHandlers["onStart"]) => ((handlers.onStart = callback), pan),
        onUpdate: (callback: PanHandlers["onUpdate"]) => ((handlers.onUpdate = callback), pan),
        onFinalize: (callback: PanHandlers["onFinalize"]) => (
          (handlers.onFinalize = callback),
          pan
        ),
      };
      return pan;
    },
  },
}));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: (props: NativeProps) => {
      useLayoutEffect(() => {
        props.onLayout?.();
      }, []);
      return (
        <div
          ref={(element) => {
            if (element && props.onLayout) layoutHandlers.set(element, props.onLayout);
          }}
          style={props.style as CSSProperties}
        >
          {props.children}
        </div>
      );
    },
  },
  useSharedValue: <T,>(initial: T) =>
    useState(() => {
      let current = initial;
      return {
        get: () => current,
        set: (next: T) => {
          current = next;
        },
        get value() {
          return current;
        },
        set value(next: T) {
          current = next;
        },
      };
    })[0],
  useAnimatedStyle: (updater: () => Record<string, unknown>) => updater(),
}));
vi.mock("react-native-keyboard-controller", () => ({
  useKeyboardState: <T,>(select: (value: typeof state.keyboard) => T) => select(state.keyboard),
  useReanimatedKeyboardAnimation: () => ({
    height: {
      get: () => (state.keyboard.isVisible ? -state.keyboard.height : 0),
      set: () => {},
      get value() {
        return state.keyboard.isVisible ? -state.keyboard.height : 0;
      },
    },
  }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("../../components/ComposerSurface", () => ({
  useComposerChrome: () => ({ borderRadius: state.radius }),
  useComposerBottomInset: () => 34,
}));
vi.mock("../../components/ui/useBarInset", () => ({ useBarOverlap: () => 44 }));
vi.mock("../layout/workspace-content-width", () => ({ useWorkspaceContentWidth: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: NativeProps) => <span>{props.children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));
vi.mock("../../state/quickReplies", async () => {
  const { Atom } = await import("effect/reactivity");
  const readOnly = Atom.make(false);
  return {
    quickReplies: {
      permissionAtom: () => readOnly,
      list: async () => ({
        replies: [{ id: "one", revision: "1", text: "Saved reply" }],
        devices: [],
      }),
      position: () => state.position,
      subscribePosition: (listener: () => void) => {
        state.positionListeners.add(listener);
        return () => {
          state.positionListeners.delete(listener);
        };
      },
      setPosition: (next: StoredPosition) => {
        state.position = next;
        for (const listener of state.positionListeners) listener();
      },
    },
  };
});
vi.mock("../../components/ui/IconButton", () => ({
  IconButton: (props: NativeProps) => (
    <button type="button" aria-label={props.accessibilityLabel} onClick={props.onPress}>
      Close
    </button>
  ),
}));
vi.mock("../../state/use-thread-detail", () => ({ useQuietThreadStructure: () => null }));
vi.mock("./ComposerCommandPopover", () => ({
  ComposerCommandPopover: () => <div>Command suggestions</div>,
}));
vi.mock("./ComposerPopoverAnchor", () => ({
  ComposerPopoverAnchor: (props: NativeProps) => <>{props.children}</>,
}));
vi.mock("../../lib/backHandler", () => ({
  useHardwareBack: (_active: boolean, back: () => boolean) => {
    useLayoutEffect(() => {
      state.back = back;
      return () => {
        state.back = null;
      };
    }, [back]);
  },
}));
vi.mock(import("@t3tools/client-runtime/state/context-window"), { spy: true });

import { OverlayPortalHost } from "../../components/ui/OverlayPortal";
import { QuickRepliesButton } from "./QuickReplies";
import type { ThreadDetailScreenProps } from "./ThreadDetailScreen";
import { ComposerContextUsage } from "./ComposerContextUsage";

function readyUsage() {
  const usage = deriveLatestContextWindowSnapshot([], {
    usedTokens: 42_000,
    maxTokens: 100_000,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
    updatedAt: "2026-12-01T00:00:00.000Z",
  })!;
  vi.mocked(deriveContextWindowDisplay).mockReturnValue({ status: "ready", usage });
}

const initialProps = {
  thread: null,
  draftKey: "one",
  draftText: "#",
  hidden: false,
  commandMenu: {
    trigger: { kind: "pull-request" as const, query: "", rangeStart: 0, rangeEnd: 1 },
    items: [],
    isLoading: false,
    error: null,
    onSelect: () => {},
  },
};

function setup(content?: ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.focused = true;
  state.keyboard = { isVisible: true, height: 300 };
  state.back = null;
  state.radius = 27;
  state.pans.length = 0;
  state.position = null;
  state.positionListeners.clear();
  readyUsage();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let props = initialProps;
  const render = (next = content) =>
    act(() =>
      root.render(
        <OverlayPortalHost>{next ?? <ComposerContextUsage {...props} />}</OverlayPortalHost>,
      ),
    );
  render();
  return {
    container,
    get trigger() {
      return container.querySelector<HTMLButtonElement>('button[aria-label="Context 42%"]')!;
    },
    open: () =>
      act(() =>
        container.querySelector<HTMLButtonElement>('button[aria-label="Context 42%"]')!.click(),
      ),
    update(next: Partial<Pick<typeof props, "draftKey" | "draftText" | "hidden">>) {
      props = { ...props, ...next };
      render();
    },
    remount: (next: ReactNode) => render(next),
    rerender: () => render(),
    [Symbol.dispose]() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

it("opens quick replies without a backdrop and closes them from the same button", async () => {
  const screen = {
    environmentId: EnvironmentId.make("local"),
    canOperateThread: true,
    connectionStateLabel: "connected",
  } as ThreadDetailScreenProps;
  using fixture = setup(<QuickRepliesButton screen={screen} hidden={false} />);
  const trigger = fixture.container.querySelector<HTMLButtonElement>(
    'button[aria-label="Quick replies"]',
  )!;
  await act(async () => trigger.click());
  expect(fixture.container.textContent).toContain("Saved reply");
  expect(fixture.container.querySelector("[data-backdrop]")).toBeNull();
  expect(fixture.container.querySelector('[data-accessibility="auto"]')).not.toBeNull();
  expect(fixture.container.querySelector('[data-hidden="true"]')).toBeNull();
  using measure = vi.spyOn(node, "measureInWindow");
  act(() => layoutHandlers.get(trigger.parentElement!)!());
  expect(fixture.container.textContent).toContain("Saved reply");
  expect(measure).toHaveBeenCalled();
  act(() => trigger.click());
  expect(fixture.container.textContent).not.toContain("Saved reply");
});

it("drags quick replies within bounds, closes an open popover, and persists position across remounts", async () => {
  const screen = {
    environmentId: EnvironmentId.make("local"),
    canOperateThread: true,
    connectionStateLabel: "connected",
  } as ThreadDetailScreenProps;
  using fixture = setup(<QuickRepliesButton screen={screen} hidden={false} />);
  const trigger = fixture.container.querySelector<HTMLButtonElement>(
    'button[aria-label="Quick replies"]',
  )!;
  await act(async () => trigger.click());
  expect(fixture.container.textContent).toContain("Saved reply");

  const pan = state.pans.at(-1)!;
  act(() => {
    pan.onStart?.();
  });
  expect(fixture.container.textContent).not.toContain("Saved reply");

  act(() => {
    pan.onUpdate?.({ translationX: -800, translationY: -800 });
    pan.onFinalize?.({ translationX: -800, translationY: -800 }, true);
  });

  expect(state.position).toEqual({ horizontal: "left", x: 8, vertical: "top", y: 52 });
  expect(trigger.parentElement!.style.left).toBe("8px");
  expect(trigger.parentElement!.style.top).toBe("52px");

  fixture.remount(<QuickRepliesButton key="thread-b" screen={screen} hidden={false} />);
  const remountedTrigger = fixture.container.querySelector<HTMLButtonElement>(
    'button[aria-label="Quick replies"]',
  )!;
  expect(remountedTrigger.parentElement!.style.left).toBe("8px");
  expect(remountedTrigger.parentElement!.style.top).toBe("52px");
});

it("opens an in-window detail panel and restores suggestions after dismissing it", () => {
  using fixture = setup();
  const trigger = fixture.trigger;
  expect(fixture.container.textContent).toContain("Command suggestions");
  fixture.open();
  expect(fixture.trigger.getAttribute("aria-expanded")).toBe("true");
  expect(fixture.container.textContent).toContain("42,000 / 100,000 tokens");
  expect(fixture.container.textContent).not.toContain("Command suggestions");
  expect(
    fixture.container.querySelector('[data-accessibility="no-hide-descendants"]'),
  ).not.toBeNull();
  expect(fixture.container.querySelector('[data-hidden="true"]')).not.toBeNull();
  expect(state.keyboard.isVisible).toBe(true);
  act(() => fixture.container.querySelector<HTMLButtonElement>("[data-backdrop]")!.click());
  expect(fixture.container.textContent).not.toContain("42,000 / 100,000 tokens");
  expect(fixture.container.textContent).toContain("Command suggestions");
  expect(state.back).toBeNull();
  expect(fixture.container.querySelector('[data-accessibility="no-hide-descendants"]')).toBeNull();
  expect(fixture.container.querySelector('[data-hidden="true"]')).toBeNull();
  expect(fixture.trigger).toBe(trigger);
});

it.each(["draftText", "draftKey", "hidden", "blur", "keyboard"] as const)(
  "closes details when %s changes",
  (change) => {
    using fixture = setup();
    fixture.open();
    if (change === "draftText") fixture.update({ draftText: "#1" });
    if (change === "draftKey") fixture.update({ draftKey: "two" });
    if (change === "hidden") fixture.update({ hidden: true });
    if (change === "blur") {
      state.focused = false;
      fixture.rerender();
    }
    if (change === "keyboard") {
      state.keyboard = { isVisible: false, height: 0 };
      fixture.rerender();
    }
    expect(fixture.container.textContent).not.toContain("42,000 / 100,000 tokens");
    expect(fixture.trigger.getAttribute("aria-expanded")).toBe("false");
  },
);

it("consumes Android back without leaving the conversation", () => {
  using fixture = setup();
  fixture.open();
  act(() => expect(state.back?.()).toBe(true));
  expect(fixture.container.textContent).not.toContain("42,000 / 100,000 tokens");
  expect(fixture.container.textContent).toContain("Command suggestions");
});

it("closes after a keyboard shown while details were open is hidden", () => {
  using fixture = setup();
  state.keyboard = { isVisible: false, height: 0 };
  fixture.rerender();
  fixture.open();
  state.keyboard = { isVisible: true, height: 300 };
  fixture.rerender();
  state.keyboard = { isVisible: false, height: 0 };
  fixture.rerender();
  expect(fixture.trigger.getAttribute("aria-expanded")).toBe("false");
});

it.each([27, 31])("insets the visible track by the current %spt composer radius", (radius) => {
  using fixture = setup();
  state.radius = radius;
  fixture.rerender();
  expect(fixture.trigger.style.paddingInline).toBe(`${radius}px`);
});

it("toggles details closed on a second activation", () => {
  using fixture = setup();
  fixture.open();
  act(() => fixture.trigger.click());
  expect(fixture.trigger.getAttribute("aria-expanded")).toBe("false");
  expect(state.keyboard.isVisible).toBe(true);
});
