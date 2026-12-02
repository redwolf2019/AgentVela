import { expect, it } from "vite-plus/test";
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import { EnvironmentId } from "@t3tools/contracts";
import { createLocalUsageViewAtoms } from "./localUsageView.ts";
import type { DailyUsage } from "@t3tools/contracts";
type Report = { days: readonly DailyUsage[]; readAt: number };

const id = EnvironmentId.make("local");
const previous: Report = { readAt: 1, days: [] };

it("shows a dated preview only while a selected connected environment is loading", () => {
  const registry = AtomRegistry.make();
  const cached = Atom.make<Report | null>(previous);
  const scan = Atom.make<AsyncResult.AsyncResult<Report>>(AsyncResult.initial());
  const environments = Atom.make([
    { environmentId: id, label: "Local", connection: { phase: "connected" } },
  ]);
  const usage = {
    permissionAtom: () => Atom.make(true),
    cachedSnapshotAtom: () => cached,
    scanAtom: () => scan,
  };
  const view = createLocalUsageViewAtoms(usage, environments);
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
    registry.set(scan, AsyncResult.success({ readAt: 100, days: [] }));
    expect(registry.get(view.summary).previewAt).toBeNull();
    expect(registry.get(view.summary).ready).toBe(1);
  } finally {
    registry.dispose();
  }
});
