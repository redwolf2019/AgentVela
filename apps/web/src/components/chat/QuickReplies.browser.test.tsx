import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";
import { ChatCanvas } from "./ChatCanvas";
import { createChatCanvasStore } from "./canvasStore";
import { QuickRepliesButton, SaveQuickReply } from "./QuickReplies";
import "~/index.css";
import { useState, type ReactNode } from "react";

const api = vi.hoisted(() => ({ list: vi.fn(), change: vi.fn() }));
vi.mock("~/state/quickReplies", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return { quickReplies: { ...api, permissionAtom: () => allowed } };
});
const env = EnvironmentId.make("local");
const entry = { id: "reply", revision: "one", text: "Run tests\nthen report." };
const button = (name: string) => page.getByRole("button", { name, exact: true });

function renderComposer(children: ReactNode) {
  return render(<div className="fixed right-4 bottom-4">{children}</div>);
}

it("opens above the trigger and lets the first outside click focus the composer", async () => {
  api.list.mockResolvedValue({ replies: [entry], devices: [] });
  await using _screen = await renderComposer(
    <>
      <QuickRepliesButton environmentId={env} disabledReason={null} send={vi.fn()} />
      <textarea aria-label="Message" />
    </>,
  );
  const trigger = button("Quick replies");
  const triggerBounds = trigger.element().getBoundingClientRect();
  await trigger.click();
  await expect.element(button("Run tests then report.")).toBeVisible();
  const panel = page.getByRole("dialog", { name: "Quick replies" });
  await vi.waitFor(() => {
    const bounds = panel.element().getBoundingClientRect();
    expect(bounds.bottom).toBeLessThanOrEqual(triggerBounds.top);
    expect(bounds.right).toBeGreaterThanOrEqual(triggerBounds.left);
    expect(bounds.left).toBeLessThanOrEqual(triggerBounds.right);
  });
  const composer = page.getByRole("textbox", { name: "Message" });
  await composer.click();
  await expect.element(composer).toHaveFocus();
  await expect.element(panel).not.toBeInTheDocument();
});

it("saves history text and sends the same saved reply twice without touching the composer", async () => {
  api.list.mockResolvedValue({ replies: [entry], devices: [] });
  api.change.mockResolvedValue({ code: null });
  const send = vi.fn(async () => true);
  await using _screen = await renderComposer(
    <>
      <textarea aria-label="Message" defaultValue="Keep draft" />
      <SaveQuickReply environmentId={env} text={entry.text} />
      <QuickRepliesButton environmentId={env} disabledReason={null} send={send} />
    </>,
  );
  await button("Save as quick reply").click();
  expect(api.change).toHaveBeenCalledWith(env, { _tag: "add", text: entry.text });
  for (const _ of [1, 2]) {
    await button("Quick replies").click();
    await button("Run tests then report.").click();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  }
  expect(send.mock.calls).toEqual([[entry.text], [entry.text]]);
  await expect.element(page.getByRole("textbox", { name: "Message" })).toHaveValue("Keep draft");
});

it("requires a fresh matching reply and keeps stale text out of the conversation", async () => {
  api.list
    .mockResolvedValueOnce({ replies: [entry], devices: [] })
    .mockResolvedValue({ replies: [], devices: [] });
  const send = vi.fn(async () => true);
  await using _screen = await renderComposer(
    <QuickRepliesButton environmentId={env} disabledReason={null} send={send} />,
  );
  await button("Quick replies").click();
  await button("Run tests then report.").click();
  await expect.element(page.getByText("This reply has changed. Choose it again.")).toBeVisible();
  expect(send).not.toHaveBeenCalled();
});

it("adds a multiline reply, edits it through options, and confirms deletion", async () => {
  let replies: { id: string; revision: string; text: string }[] = [];
  api.list.mockImplementation(async () => ({ replies, devices: [] }));
  api.change.mockImplementation(async (_env, action) => {
    if (action._tag === "add") replies = [{ id: "saved", revision: "one", text: action.text }];
    if (action._tag === "edit") replies = [{ id: "saved", revision: "two", text: action.text }];
    if (action._tag === "delete") replies = [];
    return { code: null };
  });
  await using _screen = await renderComposer(
    <QuickRepliesButton environmentId={env} disabledReason={null} send={vi.fn()} />,
  );
  await button("Quick replies").click();
  await button("Add reply").click();
  await page.getByRole("textbox", { name: "Reply text" }).fill("First\nSecond");
  await button("Save").click();
  await expect.element(button("First Second")).toBeVisible();
  await button("Reply options").click();
  await button("Edit").click();
  await page.getByRole("textbox", { name: "Reply text" }).fill("One more time");
  await button("Save").click();
  await expect.element(button("One more time")).toBeVisible();
  await button("Reply options").click();
  await button("Delete").click();
  expect(replies).toHaveLength(1);
  await button("Delete reply").click();
  await expect
    .element(page.getByText("Add a reply or save one from a user message."))
    .toBeVisible();
  expect(replies).toHaveLength(0);
});

const STORAGE_KEY = "t3code:quick-replies-floating-position";

function CanvasComposer({
  threadKey,
  send,
}: {
  readonly threadKey: string;
  readonly send: (text: string) => Promise<boolean>;
}) {
  const [store] = useState(createChatCanvasStore);
  return (
    <div style={{ display: "flex", position: "fixed", left: 60, top: 80, width: 700, height: 500 }}>
      <ChatCanvas
        store={store}
        rightPanelOpen={false}
        threadRef={null}
        preview={null}
        composerOverlayElement={null}
      >
        <div className="absolute inset-x-0 bottom-0 h-20">
          <QuickRepliesButton
            key={threadKey}
            environmentId={env}
            disabledReason={null}
            send={send}
          />
        </div>
      </ChatCanvas>
    </div>
  );
}

it("drags inside ChatCanvas, clamps to bounds, suppresses post-drag click, and persists across threads", async () => {
  const { innerWidth, innerHeight } = window;
  await page.viewport(900, 700);
  await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  localStorage.removeItem(STORAGE_KEY);
  using _storage = { [Symbol.dispose]: () => localStorage.removeItem(STORAGE_KEY) };
  api.list.mockResolvedValue({ replies: [entry], devices: [] });
  const send = vi.fn(async () => true);

  await using screen = await render(<CanvasComposer threadKey="thread-a" send={send} />);
  const canvas = screen.container.querySelector<HTMLElement>("[data-chat-canvas]")!;
  const canvasRect = canvas.getBoundingClientRect();
  const trigger = button("Quick replies");
  await expect.element(trigger).toBeVisible();

  // Open before dragging, then drag out of bounds to verify closing + clamping.
  await trigger.click();
  await expect.element(page.getByRole("dialog", { name: "Quick replies" })).toBeVisible();

  const startRect = trigger.element().getBoundingClientRect();
  const startX = startRect.left + startRect.width / 2;
  const startY = startRect.top + startRect.height / 2;
  const pointer = (type: string, x: number, y: number, buttons = 1) =>
    new PointerEvent(type, {
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      button: 0,
      buttons,
      clientX: x,
      clientY: y,
      bubbles: true,
      cancelable: true,
    });

  await act(() => {
    trigger.element().dispatchEvent(pointer("pointerdown", startX, startY));
    window.dispatchEvent(pointer("pointermove", startX - 20, startY - 20));
  });
  await expect.element(page.getByRole("dialog", { name: "Quick replies" })).not.toBeInTheDocument();

  await act(() => {
    window.dispatchEvent(pointer("pointermove", -100, -100));
    window.dispatchEvent(pointer("pointerup", -100, -100, 0));
    trigger.element().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  await expect.element(page.getByRole("dialog", { name: "Quick replies" })).not.toBeInTheDocument();

  const clampedRect = trigger.element().getBoundingClientRect();
  expect(clampedRect.left).toBe(canvasRect.left + 8);
  expect(clampedRect.top).toBe(canvasRect.top + 8);

  // Drag to a specific point inside the canvas, then verify click & reply still work.
  const targetX = canvasRect.left + 120;
  const targetY = canvasRect.top + 90;
  const midRect = trigger.element().getBoundingClientRect();
  const fromX = midRect.left + midRect.width / 2;
  const fromY = midRect.top + midRect.height / 2;
  await act(() => {
    trigger.element().dispatchEvent(pointer("pointerdown", fromX, fromY));
    window.dispatchEvent(
      pointer("pointermove", fromX + (targetX - midRect.left), fromY + (targetY - midRect.top)),
    );
    window.dispatchEvent(
      pointer("pointerup", fromX + (targetX - midRect.left), fromY + (targetY - midRect.top), 0),
    );
  });

  const movedRect = trigger.element().getBoundingClientRect();
  expect(Math.abs(movedRect.left - targetX)).toBeLessThanOrEqual(2);
  expect(Math.abs(movedRect.top - targetY)).toBeLessThanOrEqual(2);

  await trigger.click();
  await button("Run tests then report.").click();
  expect(send).toHaveBeenCalledWith(entry.text);

  // Switching threads remounts QuickRepliesButton with a new key while keeping its position.
  await screen.rerender(<CanvasComposer threadKey="thread-b" send={send} />);
  const persistedRect = button("Quick replies").element().getBoundingClientRect();
  expect(Math.abs(persistedRect.left - movedRect.left)).toBeLessThanOrEqual(1);
  expect(Math.abs(persistedRect.top - movedRect.top)).toBeLessThanOrEqual(1);
});
