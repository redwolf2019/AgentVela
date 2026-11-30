import {
  LocalUsageError,
  LocalUsageModelRate,
  type LocalUsagePriceChunk,
} from "@t3tools/contracts";
import { parseRateTable } from "@t3tools/shared/localUsagePricing";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientResponse, FetchHttpClient } from "effect/http";

const CACHE_TTL = 24 * 60 * 60 * 1000;
const RETRY_INTERVAL = 60 * 1000;
const MAX_PRICE_BYTES = 16 * 1024 * 1024;
const PRICE_URLS = [
  "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json",
  "https://api.github.com/repos/BerriAI/litellm/contents/model_prices_and_context_window.json?ref=main",
] as const;

const Cache = Schema.Struct({
  fetchedAt: Schema.Finite,
  rates: Schema.Array(Schema.Tuple([Schema.String, LocalUsageModelRate])).check(
    Schema.isMaxLength(40_000),
  ),
});
type Cache = typeof Cache.Type;
const decodeCache = Schema.decodeEffect(Schema.fromJsonString(Cache));
const encodeCache = Schema.encodeEffect(Schema.fromJsonString(Cache));
const decodeDocument = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));
const validRate = Schema.is(LocalUsageModelRate);

const boundedPriceBody = Effect.fn("LocalUsagePrices.body")(function* (
  response: HttpClientResponse.HttpClientResponse,
) {
  const body = yield* Stream.runFoldEffect(
    response.stream,
    () => ({ size: 0, chunks: [] as Uint8Array[] }),
    (state, chunk) => {
      if (state.size + chunk.byteLength > MAX_PRICE_BYTES)
        return Effect.fail(
          new LocalUsageError({ detail: "The price table exceeds its size limit." }),
        );
      state.size += chunk.byteLength;
      state.chunks.push(chunk);
      return Effect.succeed(state);
    },
  );
  return yield* decodeDocument(Buffer.concat(body.chunks).toString("utf8"));
});

const downloadPrices = Effect.fn("LocalUsagePrices.download")(
  function* (client: HttpClient.HttpClient, url: string) {
    const response = yield* client
      .get(url, { headers: { accept: "application/vnd.github.raw+json" } })
      .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
    const document = yield* boundedPriceBody(response);
    const rates = [...parseRateTable(document)].filter(
      ([name, rate]) => name.length <= 256 && validRate(rate),
    );
    if (!rates.length || rates.length > 40_000)
      return yield* new LocalUsageError({ detail: "The LiteLLM price table is invalid." });
    return rates;
  },
  Effect.scoped,
  Effect.timeout("10 seconds"),
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
);

const loadCache = Effect.fn("LocalUsagePrices.loadCache")(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;
  const info = yield* fs.stat(path);
  if (Number(info.size) > MAX_PRICE_BYTES)
    return yield* new LocalUsageError({ detail: "The price cache exceeds its size limit." });
  return yield* fs.readFileString(path).pipe(Effect.flatMap(decodeCache));
});

export const makeLocalUsagePrices = Effect.fn("LocalUsagePrices.make")(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;
  const fetchPrices = downloadPrices(http, PRICE_URLS[0]).pipe(
    Effect.catch(() => downloadPrices(http, PRICE_URLS[1])),
  );
  const lock = yield* Semaphore.make(1);
  let cache: Cache | null = null;
  let loaded = false;
  let refreshFailed = false;
  let attemptedAt = -Infinity;
  const read = Effect.fn("LocalUsagePrices.read")(function* (refresh: boolean) {
    if (!loaded) {
      cache = yield* loadCache(path).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.orElseSucceed(() => null),
      );
      loaded = true;
    }
    const now = yield* Clock.currentTimeMillis;
    let stale = refreshFailed || cache === null || now - cache.fetchedAt >= CACHE_TTL;
    if (refresh || (stale && now - attemptedAt >= RETRY_INTERVAL)) {
      attemptedAt = now;
      const rates = yield* fetchPrices.pipe(Effect.option);
      if (rates._tag === "Some") {
        cache = { fetchedAt: now, rates: rates.value };
        stale = false;
        refreshFailed = false;
        yield* encodeCache(cache).pipe(
          Effect.flatMap((contents) => writeFileStringAtomically({ filePath: path, contents })),
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
          Effect.catch((cause) =>
            Effect.logWarning("Local usage prices could not be cached", cause),
          ),
        );
      } else {
        stale = true;
        refreshFailed = true;
      }
    }
    return { cache, stale };
  }, lock.withPermits(1));
  return read;
});

export function* localUsagePriceChunks(result: {
  readonly cache: Cache | null;
  readonly stale: boolean;
}): Generator<LocalUsagePriceChunk> {
  const rates = result.cache?.rates ?? [];
  for (let offset = 0; offset < rates.length; offset += 64)
    yield { _tag: "rates", rates: rates.slice(offset, offset + 64) };
  yield {
    _tag: "complete",
    fetchedAt: result.cache?.fetchedAt ?? null,
    stale: result.stale,
    unavailable: result.cache === null,
  };
}
