import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { LocalUsageChunk } from "@t3tools/contracts";
import { collectLocalUsage, collectLocalUsagePrices } from "./localUsageData.ts";

it.effect("rejects incomplete scans, unknown sources and repeated completion", () =>
  Effect.gen(function* () {
    for (const chunks of [
      [],
      [
        { _tag: "records", sourceId: "missing", records: [] },
        { _tag: "complete", readAt: 1 },
      ],
      [
        { _tag: "complete", readAt: 1 },
        { _tag: "complete", readAt: 2 },
      ],
    ] satisfies LocalUsageChunk[][]) {
      const exit = yield* collectLocalUsage(Stream.fromIterable(chunks)).pipe(Effect.exit);
      expect(exit._tag).toBe("Failure");
    }
    expect(yield* collectLocalUsage(Stream.succeed({ _tag: "complete", readAt: 1 }))).toEqual({
      readAt: 1,
      sources: [],
    });
  }),
);

it.effect("does not publish partial prices without the final snapshot status", () =>
  Effect.gen(function* () {
    const exit = yield* collectLocalUsagePrices(Stream.succeed({ _tag: "rates", rates: [] })).pipe(
      Effect.exit,
    );
    expect(exit._tag).toBe("Failure");
  }),
);
