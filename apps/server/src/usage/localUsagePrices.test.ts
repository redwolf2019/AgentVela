import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FileSystem from "effect/FileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { FetchHttpClient } from "effect/http";
import * as TestClock from "effect/testing/TestClock";
import { makeLocalUsagePrices } from "./localUsagePrices.ts";

it.effect("retains a manual refresh failure until a later download succeeds", () =>
  Effect.gen(function* () {
    using network = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response(JSON.stringify(document)));
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "usage-price-status-" });
    const read = yield* makeLocalUsagePrices(`${root}/prices.json`);
    yield* read(false);
    yield* TestClock.adjust("61 seconds");
    network.mockRejectedValue(new Error("Offline"));
    expect((yield* read(true)).stale).toBe(true);
    expect((yield* read(false)).stale).toBe(true);
    yield* TestClock.adjust("61 seconds");
    network.mockImplementation(async () => new Response(JSON.stringify(document)));
    expect((yield* read(true)).stale).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer))),
);

const document = {
  "test-model": { input_cost_per_token: 0.00001, output_cost_per_token: 0.00002 },
};

it.effect(
  "downloads only public prices, reuses the cache, and keeps old prices after failures",
  () =>
    Effect.gen(function* () {
      using network = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () => new Response(JSON.stringify(document)));
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "usage-prices-" });
      const path = `${root}/prices.json`;
      const read = yield* makeLocalUsagePrices(path);
      const initial = yield* read(false);
      expect(initial).toMatchObject({
        stale: false,
        cache: { rates: [["test-model", { inputCostPerToken: 0.00001 }]] },
      });
      yield* read(false);
      expect(network).toHaveBeenCalledTimes(1);
      const [url, options] = network.mock.calls[0]!;
      expect(String(url)).toBe(
        "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json",
      );
      expect(options?.body).toBeUndefined();
      expect(new Headers(options?.headers).get("authorization")).toBeNull();
      expect(new Headers(options?.headers).get("cookie")).toBeNull();
      expect(new Headers(options?.headers).get("accept")).toBe("application/vnd.github.raw+json");
      yield* TestClock.adjust("25 hours");
      network.mockRejectedValue(new Error("Offline"));
      const offline = yield* read(false);
      expect(offline.stale).toBe(true);
      expect(offline.cache).toEqual(initial.cache);
      expect(network).toHaveBeenCalledTimes(3);
      yield* read(false);
      expect(network).toHaveBeenCalledTimes(3);
      yield* read(true);
      expect(network).toHaveBeenCalledTimes(5);
      const reopened = yield* makeLocalUsagePrices(path);
      expect((yield* reopened(false)).cache).toEqual(initial.cache);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer)),
    ),
);

it.effect("returns unavailable without prices and rejects malformed or oversized downloads", () =>
  Effect.gen(function* () {
    using network = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response("invalid"));
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "usage-prices-empty-" });
    const read = yield* makeLocalUsagePrices(`${root}/prices.json`);
    expect((yield* read(false)).cache).toBeNull();
    yield* TestClock.adjust("61 seconds");
    network.mockImplementation(
      async () =>
        new Response(JSON.stringify({ ...document, padding: "x".repeat(16 * 1024 * 1024 + 1) })),
    );
    expect((yield* read(true)).cache).toBeNull();
    expect(yield* fs.exists(`${root}/prices.json`)).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer))),
);
