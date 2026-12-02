import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ThreadId,
  type TranslateChatTextInput,
  TextGeneratorError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";
import { ChatTranslation, TranslateMessageButton } from "./ChatTranslation";
import { AssistantSelectionToolbar } from "./AssistantSelectionToolbar";
import "~/index.css";

const translate = vi.hoisted(() =>
  vi.fn<(input: TranslateChatTextInput) => Effect.Effect<string, TextGeneratorError>>(),
);
vi.mock("~/state/server", async () => {
  const { Atom } = await import("effect/reactivity");
  const { DEFAULT_SERVER_SETTINGS, ProviderInstanceId } = await import("@t3tools/contracts");
  const settings = {
    ...DEFAULT_SERVER_SETTINGS,
    chatTranslation: {
      ...DEFAULT_SERVER_SETTINGS.chatTranslation,
      selection: { instanceId: ProviderInstanceId.make("translator"), model: "example" },
    },
    textGenerators: {
      translator: {
        kind: "openaiCompatible",
        baseUrl: "https://model.test",
        enabled: true,
        apiKey: "",
      },
    },
  };
  const config = Atom.make({ settings, chatTranslationAvailable: true });
  const googleConfig = Atom.make({
    settings: {
      ...settings,
      chatTranslation: {
        ...settings.chatTranslation,
        useGoogleCloud: true,
        googleApiKey: "••••••",
      },
    },
    chatTranslationAvailable: true,
  });
  const unavailable = Atom.make({ settings });
  const unconfigured = Atom.make({
    settings: DEFAULT_SERVER_SETTINGS,
    chatTranslationAvailable: true,
  });
  const allowed = Atom.make(true);
  return {
    serverEnvironment: {
      configValueAtom: (id: string) =>
        id === "google"
          ? googleConfig
          : id === "old-server"
            ? unavailable
            : id === "unconfigured"
              ? unconfigured
              : config,
    },
    translateChatText: {
      permissionAtom: () => allowed,
      run: (_: unknown, { input }: { input: TranslateChatTextInput }) => translate(input),
    },
  };
});
vi.mock("~/state/session", () => ({ useEnvironmentSessionId: () => "browser-session" }));

const thread = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
function Fixture({ current = thread }: { current?: typeof thread } = {}) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  return (
    <ChatTranslation thread={current}>
      <div ref={setViewport}>
        <p data-assistant-citation-source="message-1">Before selected after</p>
        <TranslateMessageButton text="Before selected after" />
        <AssistantSelectionToolbar viewport={viewport} threadRef={current} onCite={undefined} />
      </div>
    </ChatTranslation>
  );
}

it("translates the highlighted passage, reuses it, and keeps a previous result on retry failure", async () => {
  translate.mockReset().mockReturnValue(Effect.succeed("译文"));
  await using screen = await render(<Fixture />);
  const select = async () => {
    await act(() => {
      const node = screen.getByText("Before selected after", { exact: true }).element().firstChild!;
      const range = document.createRange();
      range.setStart(node, 7);
      range.setEnd(node, 15);
      const native = window.getSelection()!;
      native.removeAllRanges();
      native.addRange(range);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", bubbles: true }));
      document.dispatchEvent(new Event("selectionchange"));
    });
    await userEvent.click(page.getByRole("button", { name: "Translate", exact: true }));
    await expect.element(page.getByText("译文", { exact: true })).toBeVisible();
  };
  await select();
  expect(translate.mock.calls[0]?.[0]).toMatchObject({
    text: "selected",
    targetLanguage: DEFAULT_SERVER_SETTINGS.chatTranslation.targetLanguage,
  });
  await userEvent.click(page.getByRole("button", { name: "Close", exact: true }));
  await select();
  expect(translate).toHaveBeenCalledTimes(1);
  translate.mockReturnValueOnce(Effect.fail(new TextGeneratorError({ detail: "offline" })));
  await userEvent.click(page.getByRole("button", { name: "Retranslate" }));
  await expect.element(page.getByRole("alert")).toBeVisible();
  await expect.element(page.getByText("译文", { exact: true })).toBeVisible();
  translate.mockReturnValue(Effect.succeed("English result"));
  await userEvent.fill(page.getByRole("textbox", { name: "Target language" }), "English");
  await userEvent.click(page.getByRole("button", { name: "Translate", exact: true }));
  await expect.element(page.getByText("English result")).toBeVisible();
  expect(translate.mock.lastCall?.[0]).toMatchObject({
    text: "selected",
    targetLanguage: "English",
  });
  await userEvent.click(page.getByRole("button", { name: "Close", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Translate entire reply" }));
  await expect.element(page.getByText("English result")).toBeVisible();
  expect(translate.mock.lastCall?.[0].text).toBe("Before selected after");
});

it("explains a missing model, hides unsupported environments, and cancels outstanding requests", async () => {
  const interrupted = vi.fn();
  translate
    .mockReset()
    .mockReturnValue(Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(interrupted))));
  const current = (id: string) => ({
    environmentId: EnvironmentId.make(id),
    threadId: ThreadId.make("cancel"),
  });
  await using screen = await render(<Fixture current={current("old-server")} />);
  const button = screen.getByRole("button", { name: "Translate entire reply" });
  await expect.element(button).not.toBeInTheDocument();
  await screen.rerender(<Fixture current={current("unconfigured")} />);
  await userEvent.click(button);
  await expect.element(page.getByRole("link", { name: "Open settings" })).toBeVisible();
  expect(translate).not.toHaveBeenCalled();
  await screen.rerender(<Fixture current={current("env")} />);
  await userEvent.click(button);
  await expect.element(page.getByRole("status")).toHaveTextContent("Translating…");
  await userEvent.click(page.getByRole("button", { name: "Close", exact: true }));
  await vi.waitFor(() => expect(interrupted).toHaveBeenCalledOnce());
});

it("opens a Google translation from a reply and attributes cached results", async () => {
  translate.mockReset().mockReturnValue(Effect.succeed("Google result"));
  await using screen = await render(
    <Fixture current={{ ...thread, environmentId: EnvironmentId.make("google") }} />,
  );
  const button = screen.getByRole("button", { name: "Translate entire reply with Google" });
  await userEvent.click(button);
  const credit = page.getByRole("link", { name: "Powered by Google Translate" });
  await expect.element(credit).toHaveAttribute("href", "https://translate.google.com/");
  expect(translate.mock.lastCall?.[0].destination).toBe("google-cloud-translation-v2");
  await userEvent.click(page.getByRole("button", { name: "Close", exact: true }));
  await userEvent.click(button);
  await expect.element(credit).toBeVisible();
  expect(translate).toHaveBeenCalledTimes(1);
});
