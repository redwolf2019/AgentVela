import "../../index.css";
import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts";
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import { GTProvider, getTranslationsSnapshot } from "gt-react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { createLocalUsageViewAtoms } from "@t3tools/client-runtime/state/localUsageView";
import type { DailyUsage } from "@t3tools/contracts";
import { render } from "../../../test/render";
import { UsageDialog } from "./UsageDialog";

const activeView = vi.hoisted(() => ({
  current: null as ReturnType<typeof createLocalUsageViewAtoms> | null,
}));
vi.mock("./usageState", () => ({
  createUsageView: () => {
    if (!activeView.current) throw new Error("Missing usage fixture");
    return activeView.current;
  },
}));

const now = Date.parse("2026-11-30T08:00:00Z");
const local = EnvironmentId.make("local");
const remote = EnvironmentId.make("remote");
const offline = EnvironmentId.make("offline");
const agent = {
  agent: "codex",
  totalTokens: 22_000,
  totalCost: 0.09,
  inputTokens: 20_000,
  outputTokens: 2_000,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  modelBreakdowns: [],
};
const snapshot: { readAt: number; days: readonly DailyUsage[] } = {
  readAt: now,
  days: [
    { period: "2026-11-29", totalTokens: 0, totalCost: 0, agents: [] },
    { period: "2026-11-30", totalTokens: 22_000, totalCost: 0.09, agents: [agent] },
  ],
};

function fixture() {
  const registry = AtomRegistry.make();
  const scan = Atom.make(AsyncResult.success(snapshot));
  const usage = {
    permissionAtom: () => Atom.make(true),
    cachedSnapshotAtom: () => Atom.make<typeof snapshot | null>(null),
    scanAtom: () => scan,
  };
  const environments = Atom.make([
    { environmentId: local, label: "MacBook Pro", connection: { phase: "connected" } },
    { environmentId: remote, label: "Linux workstation", connection: { phase: "connected" } },
    { environmentId: offline, label: "Offline environment", connection: { phase: "disconnected" } },
  ]);
  const view = createLocalUsageViewAtoms(usage, environments);
  activeView.current = view;
  return { registry, view, [Symbol.dispose]: () => registry.dispose() };
}

it("adds connected environments, reports missing hosts and changes metrics", async () => {
  using state = fixture();
  const close = vi.fn();
  await page.viewport(1280, 1000);
  await using _screen = await render(
    <RegistryContext value={state.registry}>
      <GTProvider locale="en" translations={await getTranslationsSnapshot("en")}>
        <UsageDialog onClose={close} />
      </GTProvider>
    </RegistryContext>,
    { router: false },
  );
  await expect.element(page.getByText("Reporting environments: 2 of 3")).toBeVisible();
  expect(state.registry.get(state.view.summary).totals.totalTokens).toBe(44_000);
  await page.getByText("Daily report", { exact: true }).click();
  await expect.element(page.getByRole("cell", { name: "44,000" })).toBeVisible();
  await page.getByRole("combobox", { name: "Time range" }).click();
  await page.getByRole("option", { name: "Today" }).click();
  expect(state.registry.get(state.view.summary).periods.map((row) => row.key)).toEqual([
    "2026-11-30",
  ]);
  await page.getByRole("button", { name: "Estimated cost", exact: true }).click();
  expect(state.registry.get(state.view.metric)).toBe("cost");
  await page.getByRole("checkbox", { name: /Linux workstation/ }).click();
  expect(state.registry.get(state.view.summary).totals.totalTokens).toBe(22_000);
  await expect.element(page.getByRole("img").last()).toHaveAccessibleName(/\$0\.09/);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  expect(close).toHaveBeenCalledOnce();
});

it("renders a narrow layout without horizontal overflow", async () => {
  using state = fixture();
  await page.viewport(390, 844);
  await using _restore = { [Symbol.asyncDispose]: () => page.viewport(1280, 800) };
  await using _screen = await render(
    <RegistryContext value={state.registry}>
      <GTProvider locale="zh" translations={await getTranslationsSnapshot("zh")}>
        <div style={{ maxWidth: 896, margin: "auto", padding: 24 }}>
          <UsageDialog onClose={() => {}} />
        </div>
      </GTProvider>
    </RegistryContext>,
    { router: false },
  );
  await expect.element(page.getByText("已处理 Token")).toBeVisible();
  const bar = page.getByRole("img", { name: /44K/ });
  const total = bar.getByText("44K", { exact: true }).element().getBoundingClientRect();
  const column = bar.element().getBoundingClientRect();
  expect(total.top).toBeGreaterThanOrEqual(column.top - 1);
  expect(total.bottom).toBeLessThan(column.bottom);
  expect(document.body.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
});
