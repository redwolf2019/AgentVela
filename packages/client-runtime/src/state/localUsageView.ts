import type { EnvironmentId } from "@t3tools/contracts";
import { Atom, AsyncResult } from "effect/reactivity";
import type { createLocalUsageAtoms } from "../rpc/localUsage.ts";
import {
  summarizeLocalUsage,
  usageWindowRange,
  usageProviderAvailable,
  type UsageWindow,
  type UsageMetric,
} from "./localUsageSummary.ts";
import type { LocalUsageSnapshot, LocalUsagePrices } from "./localUsageData.ts";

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
  readonly snapshot: LocalUsageSnapshot | null;
  readonly previous: LocalUsageSnapshot | null;
}
export interface UsageQuery {
  readonly window: UsageWindow;
  readonly until: number;
  readonly revision: number;
}

function environmentViews(
  usage: UsageAtoms,
  environments: Atom.Atom<readonly UsageEnvironment[]>,
  query: Atom.Atom<UsageQuery>,
  excluded: Atom.Atom<ReadonlySet<string>>,
) {
  return Atom.make((get): readonly UsageEnvironmentView[] => {
    const current = get(query);
    const skipped = get(excluded);
    return get(environments).map((environment) => {
      const id = environment.environmentId;
      const cached = get(usage.cachedSnapshotAtom(id));
      const range = usageWindowRange(current.window, current.until);
      const base = {
        id,
        label: environment.label,
        selected: !skipped.has(id),
        snapshot: null,
        previous: cached && cached.range.since <= range.since ? cached : null,
      };
      if (!base.selected) return { ...base, state: "excluded" };
      if (environment.connection.phase !== "connected") return { ...base, state: "offline" };
      if (!get(usage.permissionAtom(id))) return { ...base, state: "denied" };
      const result = get(usage.scanAtom(id, range, current.revision));
      if (result.waiting || result._tag === "Initial") return { ...base, state: "loading" };
      if (AsyncResult.isSuccess(result)) return { ...base, state: "ready", snapshot: result.value };
      return { ...base, state: "failed" };
    });
  });
}

function priceView(
  usage: UsageAtoms,
  environments: Atom.Atom<readonly UsageEnvironmentView[]>,
  revision: Atom.Atom<number>,
) {
  return Atom.make((get) => {
    const target = get(environments).find(
      (environment) =>
        environment.selected && !["denied", "offline", "failed"].includes(environment.state),
    );
    if (target === undefined)
      return { data: null as LocalUsagePrices | null, loading: false, available: false };
    const current = get(revision);
    const result = get(usage.pricesAtom(target.id, current > 0, current));
    return {
      available: true,
      data: AsyncResult.getOrElse(result, () => null),
      loading: result.waiting || result._tag === "Initial",
    };
  });
}

export function createLocalUsageViewAtoms(
  usage: UsageAtoms,
  environments: Atom.Atom<readonly UsageEnvironment[]>,
  until: number,
  timeZone: string,
) {
  const query = Atom.make<UsageQuery>({ window: "7d", until, revision: 0 });
  const excluded = Atom.make<ReadonlySet<string>>(new Set<string>());
  const metric = Atom.make<UsageMetric>("tokens");
  const priceRevision = Atom.make(0);
  const rows = environmentViews(usage, environments, query, excluded);
  const prices = priceView(usage, rows, priceRevision);
  const summary = summaryAtom(rows, prices, query, timeZone);
  return { query, excluded, metric, priceRevision, rows, prices, summary, timeZone };
}

function summaryAtom(
  rows: ReturnType<typeof environmentViews>,
  prices: ReturnType<typeof priceView>,
  query: Atom.Atom<UsageQuery>,
  timeZone: string,
) {
  return Atom.make((get) => {
    const current = get(query);
    const selected = get(rows).filter((environment) => environment.selected);
    const ready = selected.flatMap((environment) =>
      environment.snapshot === null ? [] : [{ id: environment.id, snapshot: environment.snapshot }],
    );
    const preview = ready.length
      ? []
      : selected.flatMap((environment) =>
          environment.state === "loading" && environment.previous
            ? [{ id: environment.id, snapshot: environment.previous }]
            : [],
        );
    const visible = preview.length ? preview : ready;
    const price = get(prices);
    const data = summarizeLocalUsage(
      visible,
      price.data?.rates ?? new Map(),
      current.window,
      timeZone,
      usageWindowRange(current.window, current.until),
      ready.length !== selected.length,
    );
    return {
      ...data,
      available: data.providers.some(usageProviderAvailable),
      previewAt: preview.length
        ? Math.min(...preview.map(({ snapshot }) => snapshot.readAt))
        : null,
      canRefresh: selected.some(
        (environment) => !["offline", "denied"].includes(environment.state),
      ),
      incomplete: data.incomplete || ready.length !== selected.length,
      loading: selected.some((environment) => environment.state === "loading"),
      ready: ready.length,
      selected: selected.length,
    };
  });
}
