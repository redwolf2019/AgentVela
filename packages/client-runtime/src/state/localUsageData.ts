import {
  LocalUsageError,
  type LocalUsageChunk,
  type LocalUsageSource,
  type LocalUsageRecord,
  type LocalUsagePriceChunk,
  type LocalUsageModelRate,
} from "@t3tools/contracts";
import type { RateTable } from "@t3tools/shared/localUsagePricing";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

export interface LocalUsageSnapshot {
  readonly sources: readonly {
    readonly source: LocalUsageSource;
    readonly records: readonly LocalUsageRecord[];
  }[];
  readonly readAt: number;
}

export interface LocalUsagePrices {
  readonly rates: RateTable;
  readonly fetchedAt: number | null;
  readonly stale: boolean;
  readonly unavailable: boolean;
}

export const collectLocalUsage = Effect.fn("collectLocalUsage")(function* <E, R>(
  stream: Stream.Stream<LocalUsageChunk, E, R>,
) {
  const records = new Map<string, LocalUsageRecord[]>();
  const sources = new Map<string, LocalUsageSource>();
  const state = { readAt: null as number | null };
  yield* Stream.runForEach(stream, (chunk) =>
    Effect.suspend(() => {
      if (state.readAt !== null)
        return Effect.fail(
          new LocalUsageError({ detail: "The usage stream continued after completion." }),
        );
      if (chunk._tag === "complete") state.readAt = chunk.readAt;
      else if (chunk._tag === "source") {
        if (sources.has(chunk.source.id))
          return Effect.fail(
            new LocalUsageError({ detail: "The usage stream repeated a source." }),
          );
        sources.set(chunk.source.id, chunk.source);
      } else {
        const rows = records.get(chunk.sourceId) ?? [];
        rows.push(...chunk.records);
        records.set(chunk.sourceId, rows);
      }
      return Effect.void;
    }),
  );
  if (state.readAt === null || [...records.keys()].some((id) => !sources.has(id)))
    return yield* new LocalUsageError({ detail: "The usage scan ended before completion." });
  const snapshot: LocalUsageSnapshot = {
    readAt: state.readAt,
    sources: [...sources.values()].map((source) => ({
      source,
      records: records.get(source.id) ?? [],
    })),
  };
  return snapshot;
});

export const collectLocalUsagePrices = Effect.fn("collectLocalUsagePrices")(function* <E, R>(
  stream: Stream.Stream<LocalUsagePriceChunk, E, R>,
) {
  const rates = new Map<string, LocalUsageModelRate>();
  const state = { status: null as Extract<LocalUsagePriceChunk, { _tag: "complete" }> | null };
  yield* Stream.runForEach(stream, (chunk) =>
    Effect.suspend(() => {
      if (state.status !== null)
        return Effect.fail(
          new LocalUsageError({ detail: "The price stream continued after completion." }),
        );
      if (chunk._tag === "complete") state.status = chunk;
      else for (const [model, rate] of chunk.rates) rates.set(model, rate);
      return rates.size <= 40_000
        ? Effect.void
        : Effect.fail(new LocalUsageError({ detail: "The price table exceeds its limit." }));
    }),
  );
  const complete = state.status;
  if (complete === null)
    return yield* new LocalUsageError({
      detail: "Price synchronization ended before completion.",
    });
  const snapshot: LocalUsagePrices = {
    rates,
    fetchedAt: complete.fetchedAt,
    stale: complete.stale,
    unavailable: complete.unavailable,
  };
  return snapshot;
});
