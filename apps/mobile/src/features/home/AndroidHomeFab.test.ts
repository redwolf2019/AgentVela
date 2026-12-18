import * as NodeModule from "node:module";
import { act, createElement, useContext, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  FLOATING_TABS,
  floatingTabsBarWidth,
  floatingTabsMetrics,
} from "../layout/workspace/floating-workspace-tabs";
import {
  initialWorkspaceTabsState,
  workspaceTabsReducer,
  type WorkspaceTab,
  type WorkspaceTabsState,
} from "../layout/workspace/workspace-tabs-state";
import { AndroidHomeFabLayout } from "./AndroidHomeFab.android";
import { FabTopContext } from "./FabScrollContext";
import { WorkspaceTabsContext } from "../layout/workspace/WorkspaceTabsContext";
import { WorkspaceRootScreen } from "../layout/workspace/WorkspaceRootScreen.android";

const mocks = vi.hoisted(() => ({
  split: false,
  floating: false,
  settingsOpen: false,
  state: undefined as WorkspaceTabsState | undefined,
  renderedPressables: [] as Array<{ readonly accessibilityLabel?: string }>,
  observedPaneClearance: new Map<WorkspaceTab, number | undefined>(),
}));

vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAndroidFloatingTabs: () => mocks.floating,
  useAppearancePreferences: () => ({
    appearance: { baseFontSize: 16 },
    themeVariables: {
      "--color-primary": "#1b4ed8",
      "--color-primary-foreground": "#ffffff",
    },
  }),
}));
vi.mock("../keyboard/useSoftKeyboardShowing", () => ({
  useSoftKeyboardShowing: () => false,
}));
vi.mock("@expo/ui/jetpack-compose", () => {
  const Slot = ({ children }: { readonly children?: ReactNode }) =>
    createElement("div", null, children);
  return {
    Box: Slot,
    ExtendedFloatingActionButton: Object.assign(Slot, { Icon: Slot, Text: Slot }),
    Icon: () => null,
    Text: Slot,
  };
});
vi.mock("@expo/ui/jetpack-compose/modifiers", () => ({
  defaultMinSize: () => null,
  fillMaxWidth: () => null,
  height: () => null,
  onSizeChanged: () => null,
  size: () => null,
}));
vi.mock("../../components/ui/NativeThemeHost.android", () => ({
  NativeThemeHost: ({ children }: { readonly children?: ReactNode }) =>
    createElement("div", null, children),
}));
vi.mock("../../state/workspace", () => ({
  useWorkspaceState: () => ({ state: { hasConnections: true } }),
}));
vi.mock("react-native", async () => {
  const { useLayoutEffect, useRef } = await import("react");
  return {
    BackHandler: {
      addEventListener: () => ({ remove: () => undefined }),
    },
    I18nManager: { isRTL: false },
    Keyboard: { dismiss: () => undefined },
    Pressable: (props: { readonly accessibilityLabel?: string; readonly children?: ReactNode }) => {
      mocks.renderedPressables.push({ accessibilityLabel: props.accessibilityLabel });
      return createElement("button", null, props.children);
    },
    StyleSheet: { absoluteFill: {}, create: <T>(styles: T) => styles },
    useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 }),
    View: (props: {
      readonly children?: ReactNode;
      readonly onLayout?: (event: {
        readonly nativeEvent: { readonly layout: { readonly width: number } };
      }) => void;
    }) => {
      const fired = useRef(false);
      useLayoutEffect(() => {
        if (!fired.current && props.onLayout) {
          fired.current = true;
          props.onLayout({ nativeEvent: { layout: { width: 400 } } });
        }
      });
      return createElement("div", null, props.children);
    },
  };
});
vi.mock("react-native-safe-area-context", async () => {
  const { createContext, useContext } = await import("react");
  const Context = createContext({ top: 0, right: 0, bottom: 24, left: 0 });
  return {
    SafeAreaInsetsContext: Context,
    useSafeAreaInsets: () => useContext(Context),
  };
});
vi.mock("../layout/AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({
    layout: { usesSplitView: mocks.split },
    startNewTask: () => undefined,
  }),
}));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
vi.mock("../layout/adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ openWorkspaceTab: () => undefined }),
}));
vi.mock("../layout/workspace/navigation-tabs", () => ({
  useEnabledNavigationTabs: () => ["threads", "pullRequests", "issues", "usage"],
}));
vi.mock("../layout/workspace/AndroidWorkspaceTabsProvider", () => ({
  useAndroidWorkspaceRoot: () => ({
    key: "root",
    settingsOpen: mocks.settingsOpen,
    settingsRoute: undefined,
    settingsPage: null,
  }),
}));
vi.mock("../layout/workspace/WorkspaceTabsContext", async () => {
  const { createContext, useContext } = await import("react");
  const Context = createContext<{
    readonly state: WorkspaceTabsState;
    readonly dispatch: () => undefined;
    readonly bottomClearance?: number;
  } | null>(null);
  return {
    WorkspaceTabsContext: Context,
    useWorkspaceTabs: () =>
      useContext(Context) ?? { state: mocks.state, dispatch: () => undefined, bottomClearance: 16 },
  };
});
vi.mock("../layout/workspace/WorkspaceExtraTab", () => ({
  WorkspaceExtraTab: ({ tab }: { readonly tab: WorkspaceTab }) => {
    mocks.observedPaneClearance.set(tab, useContext(WorkspaceTabsContext)?.bottomClearance);
    return null;
  },
}));
vi.mock("../../native/StackHeader", () => ({ NativeStackScreenOptions: () => null }));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../layout/WorkspaceEmptyDetail", () => ({ WorkspaceEmptyDetail: () => null }));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children: ReactNode }) => createElement("div", null, children),
}));
vi.mock("../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ fabClearance: 148, iconSize: 24, scale: 1, fabSize: 56 }),
}));
vi.mock("./AndroidHomeFab", async () => await import("./AndroidHomeFab.android"));
vi.mock("./HomeRouteScreen", () => ({
  HomeRouteScreen: () => {
    mocks.observedPaneClearance.set("threads", useContext(WorkspaceTabsContext)?.bottomClearance);
    return null;
  },
}));
vi.mock("../pull-requests/PullRequestsScreen", () => ({
  PullRequestsScreen: () => {
    mocks.observedPaneClearance.set(
      "pullRequests",
      useContext(WorkspaceTabsContext)?.bottomClearance,
    );
    return null;
  },
}));
vi.mock("../issues/IssuesScreen", () => ({ IssuesScreen: () => null }));
vi.mock("../layout/workspace/ListSearchToolbar.android", () => ({ ListSearchToolbar: () => null }));
vi.mock("../layout/workspace/AndroidWorkspaceNavigation", () => ({
  AndroidWorkspaceNavigation: () => null,
  FloatingWorkspaceTabs: () => null,
}));
vi.mock("../layout/workspace/WorkspaceNoTabs", () => ({ WorkspaceNoTabs: () => null }));
vi.mock("../../components/ui/Pane", () => ({ usePaneRole: () => "screen" }));
vi.mock("../layout/workspace/AndroidWorkspaceSidebar.android", () => ({
  AndroidWorkspaceSidebar: () => null,
}));
vi.mock("../../components/ui/WorkspaceAppBar.android", () => ({
  WorkspaceAppBarScope: ({ children }: { children: ReactNode }) => children,
}));

function setup(
  options: { split?: boolean; floating?: boolean; settingsOpen?: boolean; tab?: WorkspaceTab } = {},
) {
  mocks.split = options.split ?? false;
  mocks.floating = options.floating ?? false;
  mocks.settingsOpen = options.settingsOpen ?? false;
  mocks.state = workspaceTabsReducer(initialWorkspaceTabsState(), {
    type: "select",
    tab: options.tab ?? "threads",
  });
  mocks.renderedPressables.length = 0;
  mocks.observedPaneClearance.clear();
  const nodeRequire = NodeModule.createRequire(import.meta.url);
  const previousXmlExtension = nodeRequire.extensions[".xml"];
  nodeRequire.extensions[".xml"] = (module) => {
    module.exports = 1;
  };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return {
    [Symbol.dispose]: () => {
      if (previousXmlExtension) {
        nodeRequire.extensions[".xml"] = previousXmlExtension;
      } else {
        delete nodeRequire.extensions[".xml"];
      }
      vi.unstubAllGlobals();
    },
  };
}

describe("AndroidHomeFabLayout and WorkspaceRootScreen compose visibility", () => {
  it("shows the New thread FAB only on the threads tab", async () => {
    using _env = setup({ floating: false, tab: "threads" });
    const root = createRoot(document.createElement("div"));
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
    await act(async () =>
      root.render(
        createElement(AndroidHomeFabLayout, {
          paneWidth: 400,
          onStartNewTask: () => undefined,
        }),
      ),
    );
    expect(mocks.renderedPressables).toContainEqual(
      expect.objectContaining({ accessibilityLabel: "New thread" }),
    );
  });

  it.each(["usage", "pullRequests", "issues", "workflows"] as const)(
    "hides the New thread FAB on the %s tab",
    async (tab) => {
      using _env = setup({ floating: true, tab });
      const root = createRoot(document.createElement("div"));
      using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
      await act(async () =>
        root.render(
          createElement(AndroidHomeFabLayout, {
            paneWidth: 400,
            reserveSafeAreaBottom: true,
            onStartNewTask: () => undefined,
          }),
        ),
      );
      expect(mocks.renderedPressables).toHaveLength(0);
    },
  );

  it("hides the New thread FAB when Settings is open or showCompose is false", async () => {
    {
      using _env = setup({ floating: true, settingsOpen: true, tab: "threads" });
      const root = createRoot(document.createElement("div"));
      using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
      await act(async () =>
        root.render(
          createElement(AndroidHomeFabLayout, {
            paneWidth: 400,
            onStartNewTask: () => undefined,
          }),
        ),
      );
      expect(mocks.renderedPressables).toHaveLength(0);
    }
    {
      using _env = setup({ floating: false, settingsOpen: false, tab: "threads" });
      const root = createRoot(document.createElement("div"));
      using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
      await act(async () =>
        root.render(
          createElement(AndroidHomeFabLayout, {
            paneWidth: 400,
            showCompose: false,
            onStartNewTask: () => undefined,
          }),
        ),
      );
      expect(mocks.renderedPressables).toHaveLength(0);
    }
  });

  it("preserves floating-tab bottom clearance on Usage while hiding the FAB", async () => {
    using _env = setup({ floating: true, tab: "usage" });
    const paneWidth = 400;
    const expectedBarWidth = floatingTabsBarWidth(paneWidth, 0);
    const expectedMetrics = floatingTabsMetrics(5, 1, 56, expectedBarWidth);
    const expectedClearance =
      24 + FLOATING_TABS.bottom + FLOATING_TABS.edge + expectedMetrics.height;

    let observedClearance: number | undefined;
    let observedBottomInset: number | undefined;
    let observedFabTop: number | undefined = -1;
    function Probe() {
      observedClearance = useContext(WorkspaceTabsContext)?.bottomClearance;
      observedBottomInset = useContext(SafeAreaInsetsContext)?.bottom;
      observedFabTop = useContext(FabTopContext);
      return null;
    }

    const root = createRoot(document.createElement("div"));
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
    await act(async () =>
      root.render(
        createElement(
          AndroidHomeFabLayout,
          {
            paneWidth,
            reserveSafeAreaBottom: true,
            onStartNewTask: () => undefined,
          },
          createElement(Probe),
        ),
      ),
    );

    expect(mocks.renderedPressables).toHaveLength(0);
    expect(observedClearance).toBe(expectedClearance);
    expect(observedBottomInset).toBe(expectedClearance);
    expect(observedFabTop).toBeUndefined();
  });

  it("drops Material 3 FAB bottom clearance on non-threads tabs in WorkspaceRootScreen", async () => {
    {
      using _env = setup({ floating: false, tab: "usage" });
      const root = createRoot(document.createElement("div"));
      using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
      await act(async () => root.render(createElement(WorkspaceRootScreen)));
      expect(mocks.renderedPressables).toHaveLength(0);
      expect(mocks.observedPaneClearance.get("usage")).toBe(16);
    }
    {
      using _env = setup({ floating: false, tab: "pullRequests" });
      const root = createRoot(document.createElement("div"));
      using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
      await act(async () => root.render(createElement(WorkspaceRootScreen)));
      expect(mocks.renderedPressables).toHaveLength(0);
      expect(mocks.observedPaneClearance.get("pullRequests")).toBe(16);
    }
    {
      using _env = setup({ floating: false, tab: "threads" });
      const root = createRoot(document.createElement("div"));
      using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
      await act(async () => root.render(createElement(WorkspaceRootScreen)));
      expect(mocks.renderedPressables).toContainEqual(
        expect.objectContaining({ accessibilityLabel: "New thread" }),
      );
      expect(mocks.observedPaneClearance.get("threads")).toBe(164);
    }
    {
      using _env = setup({ floating: true, tab: "usage" });
      const expectedBarWidth = floatingTabsBarWidth(400, 0);
      const expectedMetrics = floatingTabsMetrics(5, 1, 56, expectedBarWidth);
      const expectedClearance =
        24 + FLOATING_TABS.bottom + FLOATING_TABS.edge + expectedMetrics.height;
      const root = createRoot(document.createElement("div"));
      using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
      await act(async () => root.render(createElement(WorkspaceRootScreen)));
      expect(mocks.renderedPressables).toHaveLength(0);
      expect(mocks.observedPaneClearance.get("usage")).toBe(expectedClearance);
    }
  });
});
