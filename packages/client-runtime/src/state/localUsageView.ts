import type { EnvironmentId } from "@t3tools/contracts";
import { Atom, AsyncResult } from "effect/reactivity";
import type { createLocalUsageAtoms, DailyUsageReport } from "../rpc/localUsage.ts";
import type { UsageMetric } from "./localUsageSummary.ts";
import { summarizeDailyUsage } from "./dailyUsageSummary.ts";

type UsageAtoms = ReturnType<typeof createLocalUsageAtoms>;
export interface UsageEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connection: { readonly phase: string };
}
export interface UsageEnvironmentView {
  readonly id: EnvironmentId;
  readonly label: string;
  readonly selected: boolean;
  readonly state: "excluded" | "offline" | "denied" | "loading" | "failed" | "ready";
  readonly snapshot: DailyUsageReport | null;
  readonly previous: DailyUsageReport | null;
}
export const DAILY_WINDOWS = [1, 7, 30] as const;
export type DailyWindow = (typeof DAILY_WINDOWS)[number];

export function createLocalUsageViewAtoms(
  usage: UsageAtoms,
  environments: Atom.Atom<readonly UsageEnvironment[]>,
) {
  const window = Atom.make<DailyWindow>(7);
  const revision = Atom.make(0);
  const excluded = Atom.make<ReadonlySet<string>>(new Set<string>());
  const metric = Atom.make<UsageMetric>("tokens");
  const rows = Atom.make((get): readonly UsageEnvironmentView[] => {
    const skipped = get(excluded);
    return get(environments).map((environment) => {
      const id = environment.environmentId;
      const base = {
        id,
        label: environment.label,
        selected: !skipped.has(id),
        snapshot: null,
        previous: null,
      };
      if (!base.selected) return { ...base, state: "excluded" };
      if (environment.connection.phase !== "connected") return { ...base, state: "offline" };
      if (!get(usage.permissionAtom(id))) return { ...base, state: "denied" };
      const result = get(usage.scanAtom(id, get(revision)));
      if (result.waiting || result._tag === "Initial")
        return { ...base, state: "loading", previous: get(usage.cachedSnapshotAtom(id)) };
      if (AsyncResult.isSuccess(result)) return { ...base, state: "ready", snapshot: result.value };
      return { ...base, state: "failed" };
    });
  });
  const summary = Atom.make((get) => {
    const selected = get(rows).filter((row) => row.selected);
    const ready = selected.flatMap((row) =>
      row.snapshot ? [{ id: row.id, ...row.snapshot }] : [],
    );
    const preview = ready.length
      ? []
      : selected.flatMap((row) => (row.previous ? [{ id: row.id, ...row.previous }] : []));
    return {
      ...summarizeDailyUsage(ready.length ? ready : preview, get(window)),
      available: ready.length + preview.length > 0,
      previewAt: preview.length ? Math.min(...preview.map((report) => report.readAt)) : null,
      ready: ready.length,
      selected: selected.length,
      loading: selected.some((row) => row.state === "loading"),
      canRefresh: selected.some((row) => row.state !== "offline" && row.state !== "denied"),
    };
  });
  return { window, revision, excluded, metric, rows, summary };
}
