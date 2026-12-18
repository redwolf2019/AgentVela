import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  initialWorkspaceTabsState,
  workspaceTabsReducer,
  type WorkspaceTab,
} from "./workspace-tabs-state";
import { useWorkspaceCompose } from "./useWorkspaceCompose";

const mocks = vi.hoisted(() => ({
  startNewTask: vi.fn(),
  workspace: null as {
    readonly state: ReturnType<typeof initialWorkspaceTabsState>;
    readonly settingsOpen: boolean;
  } | null,
}));

vi.mock("../adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ startNewTask: mocks.startNewTask }),
}));

vi.mock("./WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => mocks.workspace,
}));

function readCompose(
  tab: WorkspaceTab | null,
  settingsOpen = false,
): ReturnType<typeof useWorkspaceCompose> {
  mocks.workspace =
    tab === null
      ? null
      : {
          state: workspaceTabsReducer(initialWorkspaceTabsState(), { type: "select", tab }),
          settingsOpen,
        };

  let result: ReturnType<typeof useWorkspaceCompose> = null;
  function Probe() {
    result = useWorkspaceCompose();
    return null;
  }

  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  using _cleanup = {
    [Symbol.dispose]: () => {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
  act(() => {
    root.render(createElement(Probe));
  });
  return result;
}

describe("useWorkspaceCompose", () => {
  it("returns the New chat action only on the threads tab", () => {
    expect(readCompose("threads")).toEqual({
      label: "New chat",
      onPress: mocks.startNewTask,
    });
  });

  it.each(["usage", "pullRequests", "issues", "workflows"] as const)(
    "returns null on the %s tab",
    (tab) => {
      expect(readCompose(tab)).toBeNull();
    },
  );

  it("returns null when Settings is open or workspace tabs context is absent", () => {
    expect(readCompose("threads", true)).toBeNull();
    expect(readCompose(null)).toBeNull();
  });
});
