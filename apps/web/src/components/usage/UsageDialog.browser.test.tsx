import "../../index.css";
import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts";
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import { GTProvider, getTranslationsSnapshot } from "gt-react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { parseRateTable } from "@t3tools/shared/localUsagePricing";
import { createLocalUsageViewAtoms } from "@t3tools/client-runtime/state/localUsageView";
import type { LocalUsageSnapshot } from "@t3tools/client-runtime/state/localUsageData";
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
const record = (id: string, model: string, input: number) => ({
  id,
  model,
  timestampMs: now - 3_600_000,
  speed: "standard" as const,
  totals: {
    uncachedInputTokens: input,
    cachedInputTokens: 0,
    cacheCreationTokens: 0,
    outputTokens: 2000,
    reasoningTokens: 0,
  },
});
const snapshot: LocalUsageSnapshot = {
  readAt: now,
  sources: [
    {
      source: {
        id: "claude-local",
        provider: "claude",
        instanceIds: ["claudeAgent"],
        status: "ok",
        unreadableFiles: 0,
        malformedRecords: 0,
        uncertainRecords: 0,
      },
      records: [record("claude-request", "claude-sonnet-4", 10_000)],
    },
    {
      source: {
        id: "codex-local",
        provider: "codex",
        instanceIds: ["codex"],
        status: "ok",
        unreadableFiles: 0,
        malformedRecords: 0,
        uncertainRecords: 0,
      },
      records: [record("codex-request", "gpt-5", 8000)],
    },
    {
      source: {
        id: "cursor-local",
        provider: "cursor",
        instanceIds: ["cursor"],
        status: "unsupported",
        unreadableFiles: 0,
        malformedRecords: 0,
        uncertainRecords: 0,
      },
      records: [],
    },
  ],
};

function fixture() {
  const registry = AtomRegistry.make();
  const scans = Atom.family((id: EnvironmentId) =>
    Atom.make(
      AsyncResult.success(
        id === local
          ? snapshot
          : {
              ...snapshot,
              sources: snapshot.sources.map((source) => ({
                ...source,
                source: { ...source.source, id: `${source.source.id}-remote` },
              })),
            },
      ),
    ),
  );
  const cached = Atom.family((_id: EnvironmentId) =>
    Atom.make<(LocalUsageSnapshot & { range: { since: number; until: number } }) | null>(null),
  );
  const prices = Atom.make(
    AsyncResult.success({
      rates: parseRateTable({
        "gpt-5": { input_cost_per_token: 0.00000125, output_cost_per_token: 0.00001 },
        "claude-sonnet-4": { input_cost_per_token: 0.000003, output_cost_per_token: 0.000015 },
      }),
      fetchedAt: now,
      stale: false,
      unavailable: false,
    }),
  );
  const usage = {
    permissionAtom: () => Atom.make(true),
    cachedSnapshotAtom: cached,
    scanAtom: scans,
    pricesAtom: () => prices,
  };
  const environments = Atom.make([
    { environmentId: local, label: "MacBook Pro", connection: { phase: "connected" } },
    { environmentId: remote, label: "Linux workstation", connection: { phase: "connected" } },
    { environmentId: offline, label: "Offline environment", connection: { phase: "disconnected" } },
  ]);
  const view = createLocalUsageViewAtoms(usage, environments, now, "Asia/Shanghai");
  activeView.current = view;
  return { registry, view, [Symbol.dispose]: () => registry.dispose() };
}

it("deduplicates copies, exposes unavailable agents, filters environments and changes metrics", async () => {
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
  await expect.element(page.getByText("2 duplicate records excluded.")).toBeVisible();
  await expect
    .element(page.getByRole("img", { name: /22K/ }).getByText("22K", { exact: true }))
    .toBeVisible();
  expect(state.registry.get(state.view.summary).totals.totalTokens).toBe(22_000);
  await page.getByText("Cursor", { exact: true }).click();
  await expect
    .element(page.getByText("Local statistics unavailable", { exact: true }).first())
    .toBeVisible();
  await page.getByRole("button", { name: "Estimated cost", exact: true }).click();
  expect(state.registry.get(state.view.metric)).toBe("cost");
  await page.getByRole("checkbox", { name: /Linux workstation/ }).click();
  expect(state.registry.get(state.view.summary).duplicates).toBe(0);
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
  const bar = page.getByRole("img", { name: /22K/ });
  const total = bar.getByText("22K", { exact: true }).element().getBoundingClientRect();
  const column = bar.element().getBoundingClientRect();
  expect(total.top).toBeGreaterThanOrEqual(column.top - 1);
  expect(total.bottom).toBeLessThan(column.bottom);
  expect(document.body.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
});
