import type { LocalUsageRecord, LocalUsageTokens } from "@t3tools/contracts";
import type { LocalUsageSnapshot } from "./localUsageData.ts";

export interface OwnedUsageRecord {
  record: LocalUsageRecord;
  provider: string;
  environmentId: string;
}

function mergeRecord(first: LocalUsageRecord, second: LocalUsageRecord): LocalUsageRecord {
  const totals = { ...first.totals };
  for (const field of Object.keys(totals) as (keyof LocalUsageTokens)[])
    totals[field] = Math.max(totals[field], second.totals[field]);
  return {
    ...first,
    model:
      first.model.startsWith("antigravity-model-") || first.model === "antigravity-unknown"
        ? second.model
        : first.model,
    timestampMs: first.timestampMs ?? second.timestampMs,
    totals,
    cacheCreation1hTokens: Math.max(
      first.cacheCreation1hTokens ?? 0,
      second.cacheCreation1hTokens ?? 0,
    ),
  };
}

type IdentityGroup = OwnedUsageRecord & {
  parent: number;
  environmentRecords: Map<string, LocalUsageRecord>;
};

function mergeGroups(first: IdentityGroup, second: IdentityGroup, parent: number) {
  first.record = mergeRecord(first.record, second.record);
  for (const [id, record] of second.environmentRecords) {
    const previous = first.environmentRecords.get(id);
    first.environmentRecords.set(id, previous ? mergeRecord(previous, record) : record);
  }
  second.parent = parent;
}

function identityGroups() {
  const groups: IdentityGroup[] = [];
  const identities = new Map<string, number>();
  const root = (index: number): number => {
    let current = index;
    while (groups[current]!.parent !== current) current = groups[current]!.parent;
    while (groups[index]!.parent !== index) {
      const parent = groups[index]!.parent;
      groups[index]!.parent = current;
      index = parent;
    }
    return current;
  };
  return {
    append(value: OwnedUsageRecord) {
      let index = groups.length;
      groups.push({
        ...value,
        parent: index,
        environmentRecords: new Map([[value.environmentId, value.record]]),
      });
      const aliases =
        value.record.id === null ? [] : [value.record.id, ...(value.record.aliases ?? [])];
      for (const alias of aliases) {
        const key = `${value.provider.length}:${value.provider}${alias}`;
        const previous = identities.get(key);
        if (previous !== undefined) {
          const existing = root(previous);
          const current = root(index);
          if (existing !== current) {
            const first = Math.min(existing, current),
              second = Math.max(existing, current);
            mergeGroups(groups[first]!, groups[second]!, first);
            index = first;
          }
        }
        identities.set(key, index);
      }
    },
    values: () => groups.filter((group, index) => group.parent === index),
    count: () => groups.length,
  };
}

export function uniqueLocalUsage(
  environments: readonly { id: string; snapshot: LocalUsageSnapshot }[],
) {
  const sources = new Map<
    string,
    { environmentId: string; readAt: number; data: LocalUsageSnapshot["sources"][number] }
  >();
  let duplicateSourceRecords = 0;
  for (const env of environments)
    for (const data of env.snapshot.sources) {
      const previous = sources.get(data.source.id);
      if (previous === undefined || previous.readAt < env.snapshot.readAt) {
        duplicateSourceRecords += previous?.data.records.length ?? 0;
        sources.set(data.source.id, { environmentId: env.id, readAt: env.snapshot.readAt, data });
      } else duplicateSourceRecords += data.records.length;
    }
  const groups = identityGroups();
  for (const { environmentId, data } of sources.values())
    for (const record of data.records)
      groups.append({ record, environmentId, provider: data.source.provider });
  const records = groups.values();
  return {
    records,
    sources: [...sources.values()],
    duplicates: duplicateSourceRecords + groups.count() - records.length,
    incomplete: [...sources.values()].some(
      ({ data }) => data.source.status !== "ok" || data.source.uncertainRecords > 0,
    ),
  };
}
