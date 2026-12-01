import "~/index.css";
import {
  deriveContextWindowDisplay,
  deriveLatestContextWindowSnapshot,
} from "@t3tools/client-runtime/state/context-window";
import { ProviderInstanceId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ComposerBanner } from "./ComposerBanner";
import { ComposerContextUsage } from "./ComposerContextUsage";
import { ComposerSurface } from "./ComposerSurface";

vi.mock(import("@t3tools/client-runtime/state/context-window"), { spy: true });
vi.mock(import("../../state/entities"), () => ({ useQuietThreadProjection: () => null }));

const selection = { instanceId: ProviderInstanceId.make("codex"), model: "test-model" };

function report(usedTokens: number, maxTokens: number | null = 100_000) {
  const usage = deriveLatestContextWindowSnapshot([], {
    usedTokens,
    maxTokens,
    modelSelection: selection,
    updatedAt: "2026-12-01T00:00:00.000Z",
  });
  if (usage === null) throw new Error("Expected a usage snapshot");
  vi.mocked(deriveContextWindowDisplay).mockReturnValue({ status: "ready", usage });
}

function expectTrackToClearCorners(trigger: Element, card: Element) {
  const track = trigger.lastElementChild!.getBoundingClientRect();
  const bounds = card.getBoundingClientRect();
  const style = getComputedStyle(card);
  expect(track.left).toBeGreaterThanOrEqual(
    bounds.left + Number.parseFloat(style.borderTopLeftRadius),
  );
  expect(track.right).toBeLessThanOrEqual(
    bounds.right - Number.parseFloat(style.borderTopRightRadius),
  );
  expect(trigger.getBoundingClientRect().left).toBe(bounds.left);
  expect(trigger.getBoundingClientRect().right).toBe(bounds.right);
}

it("keeps usage details keyboard-accessible as reports change", async () => {
  vi.mocked(deriveContextWindowDisplay).mockReset();
  report(42_000);
  await using screen = await render(
    <ComposerContextUsage threadRef={null} selection={selection} />,
  );
  const trigger = screen.getByRole("button", { name: "Context 42%" });
  trigger.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("42,000 / 100,000 tokens", { exact: true })).toBeVisible();

  report(85_000);
  await screen.rerender(<ComposerContextUsage threadRef={null} selection={selection} />);
  await expect.element(page.getByText("85,000 / 100,000 tokens", { exact: true })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("button", { name: "Context 85%" })).toHaveFocus();
});

it("updates the bar without retaining stale fills or labeling missing data as zero", async () => {
  vi.mocked(deriveContextWindowDisplay).mockReset();
  report(79_000);
  await using screen = await render(
    <ComposerContextUsage threadRef={null} selection={selection} />,
  );
  const fill = screen.container.querySelector<HTMLElement>("[aria-hidden] > span")!;
  expect(fill.style.width).toBe("79%");
  expect(fill).toHaveClass("bg-muted-foreground");

  for (const [used, color] of [
    [80_000, "bg-warning"],
    [90_000, "bg-error"],
  ] as const) {
    report(used);
    await screen.rerender(<ComposerContextUsage threadRef={null} selection={selection} />);
    expect(fill.style.width).toBe(`${used / 1_000}%`);
    expect(fill).toHaveClass(color);
  }

  report(42_000, null);
  await screen.rerender(<ComposerContextUsage threadRef={null} selection={selection} />);
  expect(fill.style.width).toBe("0%");
  await screen.getByRole("button", { name: "Context: 42K tokens" }).click();
  await expect
    .element(page.getByText("42,000 tokens used. Window limit unavailable."))
    .toBeVisible();
  await userEvent.keyboard("{Escape}");

  for (const [status, label] of [
    ["updating", "Context updating"],
    ["unavailable", "Context unavailable"],
  ] as const) {
    vi.mocked(deriveContextWindowDisplay).mockReturnValue({ status, usage: null });
    await screen.rerender(<ComposerContextUsage threadRef={null} selection={selection} />);
    expect(fill.style.width).toBe("0%");
    await expect.element(screen.getByRole("button", { name: label })).toBeVisible();
  }
});

it("joins attached banners to the input without covering their controls", async () => {
  vi.mocked(deriveContextWindowDisplay).mockReset();
  report(100_000);
  await using screen = await render(
    <ComposerSurface.Shell className="max-w-sm">
      <ComposerSurface.Host>
        <ComposerBanner.Dock>
          <ComposerBanner.Column>
            <ComposerBanner.Attachment>
              <ComposerBanner.Root>
                <button type="button">Banner action</button>
              </ComposerBanner.Root>
            </ComposerBanner.Attachment>
          </ComposerBanner.Column>
        </ComposerBanner.Dock>
        <ComposerContextUsage threadRef={null} selection={selection} />
        <ComposerSurface.Main>
          <textarea aria-label="Message" />
        </ComposerSurface.Main>
      </ComposerSurface.Host>
    </ComposerSurface.Shell>,
  );
  const trigger = screen.getByRole("button", { name: "Context 100%" }).element();
  const connector = trigger.querySelector<HTMLElement>("[aria-hidden]")!;
  const banner = screen.container.querySelector("[data-composer-banner-surface]")!;
  const card = screen.container.querySelector("[data-chat-composer-main-surface]")!;
  const track = trigger.lastElementChild!.getBoundingClientRect();
  expect(getComputedStyle(connector).display).toBe("block");
  expect(connector.getBoundingClientRect().top).toBeLessThan(banner.getBoundingClientRect().bottom);
  expect(connector.getBoundingClientRect().bottom).toBe(card.getBoundingClientRect().top);
  expect(track.bottom).toBe(card.getBoundingClientRect().top);
  expectTrackToClearCorners(trigger, card);
  expect(trigger.getBoundingClientRect().top).toBeGreaterThanOrEqual(
    screen.getByRole("button", { name: "Banner action" }).element().getBoundingClientRect().bottom,
  );
});

it.each([false, true])(
  "keeps the bar outside the card background with context row %s",
  async (contextRow) => {
    vi.mocked(deriveContextWindowDisplay).mockReset();
    report(42_000);
    await using screen = await render(
      <ComposerSurface.Shell contextRow={contextRow}>
        <ComposerSurface.Host>
          <ComposerContextUsage threadRef={null} selection={selection} />
          <ComposerSurface.Main>
            <textarea aria-label="Message" />
          </ComposerSurface.Main>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>,
    );
    const shell = screen.container.querySelector("[data-slot=composer-shell]")!;
    const host = screen.container.querySelector("[data-slot=composer-host]")!;
    const card = screen.container.querySelector("[data-chat-composer-main-surface]")!;
    expect(getComputedStyle(shell, "::before").display).toBe("none");
    expect(getComputedStyle(host, "::before").display).toBe("none");
    expect(getComputedStyle(host, "::after").display).toBe("none");
    expect(getComputedStyle(card, "::after").display).toBe("block");
    const trigger = screen.container.querySelector<HTMLElement>(
      "[data-composer-context-usage] button",
    )!;
    expectTrackToClearCorners(trigger, card);
  },
);
