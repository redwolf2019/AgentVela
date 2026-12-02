import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { it, expect, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { ChatTranslation, TranslateMessageButton } from "./ChatTranslation";

const translationState = vi.hoisted(() => vi.fn());
vi.mock("~/state/chatTranslation", () => ({ translationSessionAtom: translationState }));

it("shows the reply without translation controls in the web client", async () => {
  const thread = { environmentId: EnvironmentId.make("web"), threadId: ThreadId.make("thread") };
  await using screen = await render(
    <ChatTranslation thread={thread}>
      <p>Reply</p>
      <TranslateMessageButton text="Reply" />
    </ChatTranslation>,
  );
  await expect.element(screen.getByText("Reply")).toBeVisible();
  await expect.element(screen.getByRole("button")).not.toBeInTheDocument();
  expect(translationState).not.toHaveBeenCalled();
});
