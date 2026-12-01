import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { QuickRepliesButton, SaveQuickReply } from "./QuickReplies";

const api = vi.hoisted(() => ({ list: vi.fn(), change: vi.fn() }));
vi.mock("~/state/quickReplies", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return { quickReplies: { ...api, permissionAtom: () => allowed } };
});
const env = EnvironmentId.make("local");
const entry = { id: "reply", revision: "one", text: "Run tests\nthen report." };
const button = (name: string) => page.getByRole("button", { name, exact: true });

it("saves history text and sends the same saved reply twice without touching the composer", async () => {
  api.list.mockResolvedValue({ replies: [entry], devices: [] });
  api.change.mockResolvedValue({ code: null });
  const send = vi.fn(async () => true);
  await using _screen = await render(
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
  await using _screen = await render(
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
  await using _screen = await render(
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
