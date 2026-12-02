import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { UsageScreen } from "./UsageScreen";

const state = vi.hoisted(() => ({
  visible: false,
  createView: vi.fn(),
  select: vi.fn(),
  back: undefined as (() => boolean) | undefined,
}));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("gt-react-native", () => ({
  T: ({ children }: { children: ReactNode }) => children,
  useGT: () => (value: string) => value,
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => ({
    periods: [],
    providers: [],
    totals: { totalTokens: 0 },
    loading: true,
    map: () => [],
  }),
}));
vi.mock("../home/home-route-visibility", () => ({ useHomeRouteVisible: () => state.visible }));
vi.mock("../layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => ({
    state: { selectedTab: "usage", previousTab: "issues" },
    bottomClearance: 16,
  }),
}));
vi.mock("../layout/workspace/useSelectWorkspaceTab", () => ({
  useSelectWorkspaceTab: () => state.select,
}));
vi.mock("../../lib/backHandler", () => ({
  useHardwareBack: (enabled: boolean, back: () => boolean) => {
    state.back = enabled ? back : undefined;
  },
}));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: ({ guardBack, onBack }: { guardBack?: boolean; onBack?: () => void }) =>
    guardBack ? <button onClick={onBack}>Back</button> : null,
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("./usageState", () => ({ createUsageView: state.createView }));
vi.mock("./UsageControls", () => ({ UsageControls: () => null, UsageEnvironments: () => null }));
vi.mock("./UsageSummary", () => ({
  UsageSummary: () => null,
  UsageNotices: () => null,
  DailyReport: () => null,
}));
vi.mock("./UsageBreakdown", () => ({ UsageBreakdown: () => null }));
vi.mock("./UsageChart", () => ({ UsageChart: () => null }));

it("mounts statistics only while visible and returns to the previous tab", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.visible = false;
  state.createView.mockReset().mockReturnValue({ summary: {}, rows: {}, metric: {} });
  state.select.mockReset();
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    act(() => root.render(<UsageScreen />));
    expect(state.createView).not.toHaveBeenCalled();
    expect(state.back).toBeUndefined();
    state.visible = true;
    act(() => root.render(<UsageScreen />));
    expect(state.createView).toHaveBeenCalledTimes(1);
    act(() => container.querySelector("button")?.click());
    expect(state.select).toHaveBeenLastCalledWith("issues");
    expect(state.back?.()).toBe(true);
    state.visible = false;
    act(() => root.render(<UsageScreen />));
    expect(state.back).toBeUndefined();
    state.visible = true;
    act(() => root.render(<UsageScreen />));
    expect(state.createView).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
