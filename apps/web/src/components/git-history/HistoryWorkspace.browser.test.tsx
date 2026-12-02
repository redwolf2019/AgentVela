import "../../index.css";
import { EnvironmentId, type GitHistoryLogInput } from "@t3tools/contracts";
import { GTProvider, getTranslationsSnapshot } from "gt-react";
import { initializeI18n } from "~/i18n/initializeI18n";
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
    committedAt: new Date(2026, 0, 1, 12).toISOString(),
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
  const empty = Atom.make(AsyncResult.success({ commits: [], nextOffset: null }));
  const pending = Atom.make(AsyncResult.initial(true));
  const detail = Atom.make(AsyncResult.success(fixture.detail));
  const diff = Atom.make(AsyncResult.success({ patch: fixture.patch, truncated: false }));
  const permission = Atom.make(false);
  return {
    gitHistory: {
      revision: () => revision,
      repository: () => repository,
      log: ({ input }: { input: GitHistoryLogInput }) => {
        if (input.query && !fixture.commit.subject.includes(input.query)) return empty;
        if (input.author && input.author !== fixture.commit.author) return empty;
        if (input.path && input.path !== fixture.detail.files[0]?.path) return empty;
        const time = Date.parse(fixture.commit.committedAt) / 1000;
        return time < (input.since ?? 0) || time > (input.until ?? Infinity) ? empty : log;
      },
      detail: ({ input }: { input: { cwd: string } }) =>
        input.cwd === "/loading" ? pending : detail,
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

const target = { environmentId: EnvironmentId.make("remote"), cwd: "/repo", name: "Example" };

async function desktopViewport() {
  const { innerWidth, innerHeight } = window;
  await page.viewport(1440, 900);
  return { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
}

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
    await using _viewport = await desktopViewport();
    using frame = otherDocument();
    await using screen = await render(
      createPortal(
        <HistoryWorkspace target={target} container={frame.child.body} />,
        frame.child.body,
      ),
    );
    await vi.waitFor(() => expect(frame.child.body.textContent).toContain("Add greeting"));
    expect(frame.child.querySelector("form")!.getBoundingClientRect().height).toBeLessThan(48);
    expect(frame.child.querySelector('input[name="since"]')).toBeNull();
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
    const metadata = frame.child.querySelector("details")!;
    expect(metadata.open).toBe(false);
    await act(() => metadata.querySelector("summary")!.click());
    expect(metadata.open).toBe(true);
    const file = Array.from(frame.child.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("hello.txt"),
    );
    file!.scrollIntoView({ block: "center" });
    const bounds = file!.getBoundingClientRect();
    await userEvent.click(frame.element, {
      position: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
    });
    await vi.waitFor(() => expectRenderedDiff(frame.child, appearance));
    const heading = frame.child.querySelector("aside h2")!;
    expect(heading.textContent).toBe("Add greeting");
    expect(heading.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      frame.child.querySelector("aside")!.getBoundingClientRect().top,
    );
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

it("clears stale details on a branch or search change and locates a SHA outside the page", async () => {
  await using _viewport = await desktopViewport();
  await using screen = await render(<HistoryWorkspace target={target} container={document.body} />);
  const row = screen.getByRole("button", { name: /Add greeting/ });
  const title = screen.getByRole("heading", { name: "Add greeting" });
  await row.click();
  await screen.getByRole("navigation").getByRole("button", { name: /main/ }).click();
  await expect.element(title).not.toBeInTheDocument();
  await row.click();
  const search = screen.getByRole("searchbox");
  await search.fill("absent");
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByText("No commits match these filters.")).toBeVisible();
  await expect.element(title).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Go to commit SHA" }).click();
  const sha = screen.getByRole("textbox", { name: "Commit SHA" });
  await sha.fill("AAAAAAA");
  await userEvent.keyboard("{Enter}");
  await expect.element(title).toBeVisible();
  await expect
    .element(screen.getByText("This commit is outside the current results page."))
    .toBeVisible();
  await screen.getByRole("button", { name: "Clear all conditions" }).click();
  await expect.element(search).toHaveValue("");
  await expect.element(title).not.toBeInTheDocument();
  await act(() => (row.element() as HTMLButtonElement).focus());
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByRole("complementary", { name: "Commit details" })).toHaveFocus();
  await userEvent.keyboard("{Tab}{Enter}");
  await expect.element(row).toHaveFocus();
});

it("validates date ranges, restores applied filters and removes them individually", async () => {
  await using _viewport = await desktopViewport();
  await using screen = await render(<HistoryWorkspace target={target} container={document.body} />);
  const open = screen.getByRole("button", { name: "Filters", exact: true });
  const apply = screen.getByRole("button", { name: "Apply filters" });
  const row = screen.getByRole("button", { name: /Add greeting/ });
  await open.click();
  await screen.getByLabelText("Author", { exact: true }).fill("Ada");
  await screen.getByLabelText("File or directory").fill("hello.txt");
  await screen.getByLabelText("From", { exact: true }).fill("2026-01-02");
  await screen.getByLabelText("Through").fill("2026-01-01");
  await apply.click();
  await expect.element(screen.getByRole("alert")).toBeVisible();
  await screen.getByLabelText("From", { exact: true }).fill("2026-01-01");
  await apply.click();
  await expect.element(row).toBeVisible();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  await open.click();
  await expect.element(screen.getByLabelText("Through")).toHaveValue("2026-01-01");
  await screen.getByLabelText("Author", { exact: true }).fill("Nobody");
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("button", { name: "Remove Author: Ada" })).toBeVisible();
  await open.click();
  await screen.getByLabelText("File or directory").fill("missing");
  await apply.click();
  await expect.element(row).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Remove File or directory: missing" }).click();
  await expect.element(row).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Remove Author: Ada" })).toBeVisible();
});

it("keeps the Chinese search toolbar on one row in the minimum window", async () => {
  using frame = otherDocument();
  using _locale = { [Symbol.dispose]: () => initializeI18n(() => {}) };
  await using _screen = await render(
    createPortal(
      <GTProvider locale="zh" translations={await getTranslationsSnapshot("zh")}>
        <HistoryWorkspace target={target} container={frame.child.body} />
      </GTProvider>,
      frame.child.body,
    ),
  );
  await vi.waitFor(() => expect(frame.child.body.textContent).toContain("筛选"));
  const form = frame.child.querySelector("form")!;
  const input = form.querySelector("input")!.getBoundingClientRect();
  for (const button of form.querySelectorAll("button")) {
    const rect = button.getBoundingClientRect();
    expect(rect.top).toBeLessThan(input.bottom);
    expect(rect.bottom).toBeGreaterThan(input.top);
    expect(rect.right).toBeLessThanOrEqual(frame.child.documentElement.clientWidth);
  }
});

it("returns focus to the selected row while commit details are loading", async () => {
  await using _viewport = await desktopViewport();
  await using screen = await render(
    <HistoryWorkspace target={{ ...target, cwd: "/loading" }} container={document.body} />,
  );
  const row = screen.getByRole("button", { name: /Add greeting/ });
  await row.click();
  await expect.element(screen.getByText("Loading commit…")).toBeVisible();
  await screen.getByRole("button", { name: "Back to commits" }).click();
  await expect.element(row).toHaveFocus();
});
