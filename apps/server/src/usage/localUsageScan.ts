// @effect-diagnostics-next-line nodeBuiltinImport:off -- The async scanner hashes record identities without retaining raw IDs.
import * as NodeCrypto from "node:crypto";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Native directory iterators keep filesystem traversal bounded.
import * as NodeFSP from "node:fs/promises";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import {
  LocalUsageRecord,
  type LocalUsageChunk,
  type LocalUsageScanInput,
  type LocalUsageSource,
} from "@t3tools/contracts";
import type { LocalUsageSourcePlan } from "./localUsageSources.ts";
import { readTranscriptFile, readUsageJsonFile, type ParsedUsage } from "./transcriptFile.ts";
import {
  openCodeDatabase,
  parseOpenCodeMessage,
  OPEN_CODE_FIELDS,
} from "./readers/openCodeUsage.ts";
import { antigravityDatabase } from "./readers/antigravityUsage.ts";
import type { UsageFileCache } from "./UsageFileCache.ts";
import type { UsageRecord } from "./usageRecord.ts";
import { localUsageRecordInWindow } from "@t3tools/shared/localUsageTime";

interface ScanContext {
  readonly environmentId: string;
  readonly signal: AbortSignal;
  readonly path: Pick<Path.Path, "join" | "basename" | "sep">;
  readonly now: () => number;
  readonly cache: UsageFileCache;
}

const hash = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");
const isRecord = Schema.is(LocalUsageRecord);
const isMissing = (cause: unknown) =>
  typeof cause === "object" && cause !== null && "code" in cause && cause.code === "ENOENT";

async function* usageFiles(
  root: string,
  accept: (name: string, path: string) => boolean,
  context: ScanContext,
): AsyncGenerator<string | null> {
  const { signal } = context;
  const directories = [root];
  while (directories.length) {
    signal.throwIfAborted();
    const directory = directories.pop()!;
    try {
      const entries = await NodeFSP.opendir(directory);
      for await (const entry of entries) {
        signal.throwIfAborted();
        const path = context.path.join(directory, entry.name);
        if (entry.isDirectory()) directories.push(path);
        else if (entry.isFile() && accept(entry.name, path)) yield path;
      }
    } catch (cause) {
      signal.throwIfAborted();
      if (!isMissing(cause)) yield null;
    }
  }
}

function serialize(record: UsageRecord): LocalUsageRecord | null {
  const result = {
    id: record.dedupeKey ? hash(JSON.stringify([record.provider, record.dedupeKey])) : null,
    ...(record.aliases === undefined
      ? {}
      : { aliases: record.aliases.map((alias) => hash(JSON.stringify([record.provider, alias]))) }),
    timestampMs: record.timestampMs,
    model: record.model,
    totals: record.totals,
    speed: record.speed,
    ...(record.rateModel === undefined ? {} : { rateModel: record.rateModel }),
    ...(record.cacheCreation1hTokens === undefined
      ? {}
      : { cacheCreation1hTokens: record.cacheCreation1hTokens }),
    ...(record.modelCalls === undefined ? {} : { modelCalls: record.modelCalls }),
  };
  return isRecord(result) ? result : null;
}

async function* sourceEvents(
  plan: LocalUsageSourcePlan,
  context: ScanContext,
): AsyncGenerator<ParsedUsage & { unreadable: number }> {
  for await (const file of usageFiles(
    plan.root!,
    sourceFileFilter(plan, context.path.sep),
    context,
  )) {
    if (file === null) {
      yield { records: [], malformed: 0, unreadable: 1 };
      continue;
    }
    try {
      for await (const event of context.cache.read(file, plan.provider, context.signal, () =>
        readSourceFile(plan, file, context),
      ))
        yield { ...event, unreadable: 0 };
    } catch (cause) {
      context.signal.throwIfAborted();
      yield { records: [], malformed: 0, unreadable: isMissing(cause) ? 0 : 1 };
    }
  }
}

function sourceFileFilter(plan: LocalUsageSourcePlan, separator: string) {
  return (name: string, path: string) =>
    plan.kind === "antigravity"
      ? name.endsWith(".db") && name !== "conversation_summaries.db"
      : plan.kind === "opencode"
        ? /^opencode(?:-[a-zA-Z0-9_-]+)?\.db$/.test(name) ||
          (name.endsWith(".json") &&
            path.includes(`${separator}storage${separator}message${separator}`))
        : (name.endsWith(".jsonl") || name.endsWith(".jsonl.zst")) &&
          (plan.provider !== "grok" || name.replace(/\.zst$/, "") === "updates.jsonl");
}

async function* readSourceFile(plan: LocalUsageSourcePlan, file: string, context: ScanContext) {
  if (plan.kind === "transcript") {
    yield* readTranscriptFile(file, plan.provider, context.signal);
    return;
  }
  if (file.endsWith(".json")) {
    const value = await readUsageJsonFile(file, OPEN_CODE_FIELDS, context.signal);
    const record =
      value === undefined
        ? null
        : parseOpenCodeMessage(value, { id: context.path.basename(file, ".json") });
    yield { records: record ? [record] : [], malformed: value === undefined ? 1 : 0 };
    return;
  }
  const aborted = Effect.callback<void>((resume) => {
    const stop = () => resume(Effect.void);
    if (context.signal.aborted) stop();
    else context.signal.addEventListener("abort", stop, { once: true });
    return Effect.sync(() => context.signal.removeEventListener("abort", stop));
  });
  const records =
    plan.kind === "antigravity"
      ? antigravityDatabase(file, context.path.basename(file, ".db"))
      : openCodeDatabase(file);
  yield* Stream.toAsyncIterable(records.pipe(Stream.interruptWhen(aborted)));
  context.signal.throwIfAborted();
}

async function* scanTranscripts(
  plan: LocalUsageSourcePlan,
  source: LocalUsageSource,
  range: LocalUsageScanInput,
  context: ScanContext,
): AsyncGenerator<LocalUsageChunk> {
  let unreadableFiles = 0;
  let malformedRecords = 0;
  let uncertainRecords = 0;
  let parsedRecords = 0;
  let incomplete = false;
  let batch: LocalUsageRecord[] = [];
  for await (const parsed of sourceEvents(plan, context)) {
    unreadableFiles += parsed.unreadable;
    malformedRecords += parsed.malformed;
    parsedRecords += parsed.records.length;
    incomplete ||= parsed.incomplete ?? false;
    for (const record of parsed.records) {
      if (!localUsageRecordInWindow(record, range)) {
        if (record.timestampMs === null) malformedRecords++;
        continue;
      }
      const serialized = serialize(record);
      if (serialized === null) {
        malformedRecords++;
        continue;
      }
      if (serialized.id === null || record.duplicationUncertain) uncertainRecords++;
      batch.push(serialized);
      if (batch.length === 128) {
        yield { _tag: "records", sourceId: source.id, records: batch };
        batch = [];
      }
    }
  }
  if (batch.length) yield { _tag: "records", sourceId: source.id, records: batch };
  const status =
    unreadableFiles || malformedRecords || incomplete
      ? "partial"
      : parsedRecords === 0
        ? "missing"
        : "ok";
  yield {
    _tag: "source",
    source: { ...source, unreadableFiles, malformedRecords, uncertainRecords, status },
  };
}

async function sourceIdentity(
  plan: LocalUsageSourcePlan,
  environmentId: string,
): Promise<LocalUsageSource> {
  const base = {
    id: hash(JSON.stringify([environmentId, plan.provider, plan.root])),
    provider: plan.provider,
    instanceIds: plan.instanceIds,
    unreadableFiles: 0,
    malformedRecords: 0,
    uncertainRecords: 0,
  };
  if (plan.root === null || plan.kind === "unsupported") return { ...base, status: "unsupported" };
  try {
    const path = await NodeFSP.realpath(plan.root);
    const stat = await NodeFSP.stat(path);
    return {
      ...base,
      id: hash(JSON.stringify([environmentId, plan.provider, path, stat.dev, stat.ino])),
      status: stat.isDirectory() ? "ok" : "failed",
    };
  } catch (cause) {
    return { ...base, status: isMissing(cause) ? "missing" : "failed" };
  }
}

export async function* scanLocalUsage(
  plans: readonly LocalUsageSourcePlan[],
  range: LocalUsageScanInput,
  context: ScanContext,
): AsyncGenerator<LocalUsageChunk> {
  const { signal } = context;
  const sources = new Map<string, { plan: LocalUsageSourcePlan; source: LocalUsageSource }>();
  for (const plan of plans) {
    signal.throwIfAborted();
    const source = await sourceIdentity(plan, context.environmentId);
    const previous = sources.get(source.id);
    sources.set(source.id, {
      plan: previous?.plan ?? plan,
      source: {
        ...source,
        instanceIds: [...new Set([...(previous?.source.instanceIds ?? []), ...source.instanceIds])],
      },
    });
  }
  for (const { plan, source } of sources.values()) {
    signal.throwIfAborted();
    if (source.status !== "ok") yield { _tag: "source", source };
    else if (plan.kind !== "unsupported") yield* scanTranscripts(plan, source, range, context);
    else yield { _tag: "source", source: { ...source, status: "unsupported" } };
  }
  yield { _tag: "complete", readAt: context.now() };
}
