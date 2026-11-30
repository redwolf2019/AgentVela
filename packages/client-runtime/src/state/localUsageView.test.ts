import { expect, it } from "vite-plus/test";
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import { EnvironmentId } from "@t3tools/contracts";
import { createLocalUsageViewAtoms } from "./localUsageView.ts";
import type { LocalUsageSnapshot } from "./localUsageData.ts";

const id = EnvironmentId.make("local");
const previous: LocalUsageSnapshot = { readAt: 1, sources: [] };

it("shows a dated preview only while a selected connected environment is loading", () => {
  const registry = AtomRegistry.make();
  const cached = Atom.make<
    (LocalUsageSnapshot & { range: { since: number; until: number } }) | null
  >({ ...previous, range: { since: 0, until: 100 } });
  const scan = Atom.make<AsyncResult.AsyncResult<LocalUsageSnapshot>>(AsyncResult.initial());
  const environments = Atom.make([
    { environmentId: id, label: "Local", connection: { phase: "connected" } },
  ]);
  const prices = Atom.make(
    AsyncResult.success({ rates: new Map(), fetchedAt: null, stale: true, unavailable: true }),
  );
  const usage = {
    permissionAtom: () => Atom.make(true),
    cachedSnapshotAtom: () => cached,
    scanAtom: () => scan,
    pricesAtom: () => prices,
  };
  const view = createLocalUsageViewAtoms(usage, environments, 100, "UTC");
  try {
    expect(registry.get(view.summary).previewAt).toBe(1);
    registry.set(environments, [
      { environmentId: id, label: "Local", connection: { phase: "disconnected" } },
    ]);
    expect(registry.get(view.summary).previewAt).toBeNull();
    expect(registry.get(view.summary).ready).toBe(0);
    registry.set(environments, [
      { environmentId: id, label: "Local", connection: { phase: "connected" } },
    ]);
    registry.set(scan, AsyncResult.success({ readAt: 100, sources: [] }));
    expect(registry.get(view.summary).previewAt).toBeNull();
    expect(registry.get(view.summary).ready).toBe(1);
  } finally {
    registry.dispose();
  }
});
