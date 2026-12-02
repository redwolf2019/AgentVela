import {
  LocalUsageError,
  type DailyUsage,
  type LocalUsageChunk,
  type LocalUsagePriceChunk,
  type LocalUsageScanInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { ServerEnvironmentIdentity } from "../environment/ServerEnvironment.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { ServerConfig } from "../config.ts";
import { makeLocalUsageSources } from "./localUsageSources.ts";
import { scanLocalUsage } from "./localUsageScan.ts";
import { makeLocalUsagePrices, localUsagePriceChunks } from "./localUsagePrices.ts";
import { UsageFileCache } from "./UsageFileCache.ts";

import { makeDailyUsage } from "./ccusage.ts";

export class LocalUsageService extends Context.Service<
  LocalUsageService,
  {
    readonly daily: Stream.Stream<DailyUsage, LocalUsageError>;
    readonly scan: (input: LocalUsageScanInput) => Stream.Stream<LocalUsageChunk, LocalUsageError>;
    readonly prices: (input: {
      readonly refresh: boolean;
    }) => Stream.Stream<LocalUsagePriceChunk, LocalUsageError>;
  }
>()("t3/usage/LocalUsageService") {}

const makeScanner = Effect.gen(function* () {
  const cache = new UsageFileCache();
  const settings = yield* ServerSettingsService;
  const config = yield* ServerConfig;
  const sources = yield* makeLocalUsageSources(config.stateDir);
  const path = yield* Path.Path;
  const identity = yield* ServerEnvironmentIdentity;
  const environmentId = yield* identity.getEnvironmentId;
  const clock = yield* Clock.Clock;
  return (input: LocalUsageScanInput) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const current = yield* settings.getSettings.pipe(
          Effect.mapError(
            () => new LocalUsageError({ detail: "Provider settings could not be read." }),
          ),
        );
        const plans = yield* sources(current);
        const controller = yield* Effect.acquireRelease(
          Effect.sync(() => new AbortController()),
          (controller) => Effect.sync(() => controller.abort()),
        );
        return Stream.fromAsyncIterable(
          scanLocalUsage(plans, input, {
            environmentId,
            cache,
            path,
            signal: controller.signal,
            now: () => clock.currentTimeMillisUnsafe(),
          }),
          () => new LocalUsageError({ detail: "Local usage could not be read." }),
        );
      }),
    );
});

export const layer = Layer.effect(
  LocalUsageService,
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const path = yield* Path.Path;
    const scan = yield* makeScanner;
    const prices = yield* makeLocalUsagePrices(
      path.join(config.stateDir, "local-usage-prices.json"),
    );
    return LocalUsageService.of({
      daily: yield* makeDailyUsage(config.stateDir),
      scan,
      prices: ({ refresh }) =>
        Stream.unwrap(
          prices(refresh).pipe(
            Effect.map((result) => Stream.fromIterable(localUsagePriceChunks(result))),
          ),
        ),
    });
  }),
);
