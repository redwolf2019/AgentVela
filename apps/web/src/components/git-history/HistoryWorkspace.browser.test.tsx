import "../../index.css";
import { EnvironmentId } from "@t3tools/contracts";
import { createPortal } from "react-dom";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../../../test/render";

const fixture = vi.hoisted(() => {
  const sha = "a".repeat(40);
  const commit = {
    sha,
    parents: [],
    author: "Ada",
    authorEmail: "ada@example.test",
    authoredAt: "2026-01-01T12:00:00Z",
    committer: "Ada",
    committerEmail: "ada@example.test",
    committedAt: "2026-01-01T12:00:00Z",
    subject: "Add greeting",
  };
  return {
    commit,
    repository: {
      root: "/repo",
      head: sha,
      branch: "main",
      shallow: false,
      refs: [{ name: "refs/heads/main", sha, kind: "local" }],
      remotes: ["origin", "upstream"],
      truncated: false,
    },
    detail: {
      commit,
      message: "Add greeting\n\n" + "A complete explanation.\n".repeat(30),
      parent: null,
      comparisonUnavailable: false,
      files: [{ path: "hello.txt", oldPath: null, status: "A" }],
      truncated: false,
    },
    patch:
      "diff --git a/hello.txt b/hello.txt\nnew file mode 100644\nindex 0000000..ce01362\n--- /dev/null\n+++ b/hello.txt\n@@ -0,0 +1 @@\n+hello\n",
  };
});

vi.mock("~/state/gitHistory", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const revision = Atom.make(0);
  const repository = Atom.make(AsyncResult.success(fixture.repository));
  const log = Atom.make(AsyncResult.success({ commits: [fixture.commit], nextOffset: null }));
  const detail = Atom.make(AsyncResult.success(fixture.detail));
  const diff = Atom.make(AsyncResult.success({ patch: fixture.patch, truncated: false }));
  const permission = Atom.make(false);
  return {
    gitHistory: {
      revision: () => revision,
      repository: () => repository,
      log: () => log,
      detail: () => detail,
      diff: () => diff,
      fetch: { label: "test-fetch", permissionAtom: () => permission },
    },
  };
});
vi.mock("~/state/environments", () => ({
  useEnvironment: () => ({ label: "Remote development", connection: { phase: "connected" } }),
}));

import { getThemeSnapshot, setAppearanceMode } from "~/hooks/useTheme";

import { HistoryWorkspace } from "./HistoryWorkspace";

function otherDocument() {
  const frame = document.createElement("iframe");
  frame.style.width = "900px";
  frame.style.height = "580px";
  document.body.append(frame);
  const child = frame.contentDocument!;
  child.documentElement.className = document.documentElement.className;
  child.documentElement.style.cssText = document.documentElement.style.cssText;
  for (const style of document.head.querySelectorAll('style, link[rel="stylesheet"]'))
    child.head.append(style.cloneNode(true));
  return { child, element: frame, [Symbol.dispose]: () => frame.remove() };
}

it.each(["light", "dark"] as const)(
  "renders %s commit details and a usable diff in another document",
  async (appearance) => {
    const previousMode = getThemeSnapshot().appearanceMode;
    using _theme = {
      [Symbol.dispose]: () => {
        setAppearanceMode(previousMode);
      },
    };
    setAppearanceMode(appearance);
    const originalViewport = { width: window.innerWidth, height: window.innerHeight };
    await using _viewport = {
      [Symbol.asyncDispose]: () => page.viewport(originalViewport.width, originalViewport.height),
    };
    await page.viewport(1440, 900);
    using frame = otherDocument();
    const target = { environmentId: EnvironmentId.make("remote"), cwd: "/repo", name: "Example" };
    await using screen = await render(
      createPortal(
        <HistoryWorkspace target={target} container={frame.child.body} />,
        frame.child.body,
      ),
    );
    await vi.waitFor(() => expect(frame.child.body.textContent).toContain("Add greeting"));
    const picker = frame.child.querySelector<HTMLButtonElement>('[aria-label="Fetch remote"]')!;
    await act(() => picker.click());
    await vi.waitFor(() => expect(frame.child.querySelector('[role="listbox"]')).not.toBeNull());
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    const origin = Array.from(frame.child.querySelectorAll<HTMLElement>('[role="option"]')).find(
      (item) => item.textContent === "origin",
    )!;
    await act(() => origin.click());
    const row = Array.from(frame.child.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Add greeting"),
    );
    await act(() => row!.click());
    await vi.waitFor(() =>
      expect(frame.child.body.textContent).toContain("A complete explanation."),
    );
    const file = Array.from(frame.child.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("hello.txt"),
    );
    file!.scrollIntoView({ block: "center" });
    const bounds = file!.getBoundingClientRect();
    await userEvent.click(frame.element, {
      position: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
    });
    await vi.waitFor(() => expectRenderedDiff(frame.child, appearance));
    await screen.unmount();
    expect(frame.child.body.childElementCount).toBe(0);
  },
);

function expectRenderedDiff(owner: Document, appearance: "light" | "dark") {
  const diff = owner.querySelector(".diff-render-surface");
  expect(diff).not.toBeNull();
  expect(diff!.getBoundingClientRect().height).toBeGreaterThanOrEqual(256);
  const shadow = diff!.querySelector("diffs-container")!.shadowRoot!;
  expect(shadow.textContent).toContain("hello");
  expect(
    owner.defaultView!.getComputedStyle(diff!.querySelector("diffs-container")!).colorScheme,
  ).toBe(appearance);
  expect(
    owner.defaultView!.getComputedStyle(shadow.querySelector("[data-diffs-header]")!).display,
  ).toBe("flex");
}
