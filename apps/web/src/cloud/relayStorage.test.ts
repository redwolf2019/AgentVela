import { TrimmedNonEmptyString } from "@t3tools/contracts";
import { RelayUserId, RelayUsername } from "@t3tools/contracts/agentVelaRelay";
import { RelayConfig, RelaySessionStorage } from "@t3tools/client-runtime/relay";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  WEB_RELAY_SESSION_STORAGE_KEY,
  layerWebRelayConfigStorage,
  layerWebRelaySessionStore,
} from "./relayStorage";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => {
      map.clear();
    },
    getItem: (key) => map.get(key) ?? null,
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, String(value));
    },
  };
}

beforeEach(() => {
  const storage = createMemoryStorage();
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("window", { localStorage: storage });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const SAMPLE_SESSION: RelaySessionStorage.StoredRelaySession = {
  relayUrl: "https://relay.example.com",
  user: {
    userId: RelayUserId.make("user-1"),
    username: RelayUsername.make("alice"),
    role: "admin",
    disabled: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  accessToken: TrimmedNonEmptyString.make("access-1"),
  accessTokenExpiresAt: "2026-01-01T01:00:00.000Z",
  refreshToken: TrimmedNonEmptyString.make("refresh-1"),
  refreshTokenExpiresAt: "2026-01-02T00:00:00.000Z",
};

describe("relayStorage", () => {
  it("persists and clears relay URL in localStorage", async () => {
    await Effect.gen(function* () {
      const storage = yield* RelayConfig.RelayConfigStorage;
      expect(Option.isNone(yield* storage.load)).toBe(true);

      yield* storage.save("https://relay.example.com");
      expect(Option.getOrNull(yield* storage.load)).toBe("https://relay.example.com");

      yield* storage.clear;
      expect(Option.isNone(yield* storage.load)).toBe(true);
    }).pipe(Effect.provide(layerWebRelayConfigStorage), Effect.runPromise);
  });

  it("round-trips and resets corrupted relay session JSON in localStorage", async () => {
    await Effect.gen(function* () {
      const store = yield* RelaySessionStorage.RelaySessionStore;
      expect(Option.isNone(yield* store.load)).toBe(true);

      yield* store.save(SAMPLE_SESSION);
      expect(Option.getOrNull(yield* store.load)).toEqual(SAMPLE_SESSION);

      localStorage.setItem(WEB_RELAY_SESSION_STORAGE_KEY, "{not-valid");
      expect(Option.isNone(yield* store.load)).toBe(true);
      expect(localStorage.getItem(WEB_RELAY_SESSION_STORAGE_KEY)).toBeNull();
    }).pipe(Effect.provide(layerWebRelaySessionStore), Effect.runPromise);
  });

  it("reports a relay session that could not be written", async () => {
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    const error = await Effect.gen(function* () {
      const store = yield* RelaySessionStorage.RelaySessionStore;
      return yield* Effect.flip(store.save(SAMPLE_SESSION));
    }).pipe(Effect.provide(layerWebRelaySessionStore), Effect.runPromise);
    expect(error._tag).toBe("RelaySessionStoreWriteError");
  });

  it("serializes relay session work across runtimes with the Web Locks API", async () => {
    await Effect.gen(function* () {
      const store = yield* RelaySessionStorage.RelaySessionStore;
      const order: Array<string> = [];
      const holding = yield* Deferred.make<void>();
      const releaseFirst = yield* Deferred.make<void>();
      const first = yield* store
        .exclusive(
          Effect.gen(function* () {
            order.push("first:start");
            yield* Deferred.succeed(holding, undefined);
            yield* Deferred.await(releaseFirst);
            order.push("first:end");
          }),
        )
        .pipe(Effect.forkChild({ startImmediately: true }));
      yield* Deferred.await(holding);
      const held = yield* Effect.promise(() => navigator.locks.query());
      expect(held.held?.length).toBe(1);

      const abandoned = yield* store
        .exclusive(Effect.sync(() => order.push("abandoned")))
        .pipe(Effect.forkChild({ startImmediately: true }));
      const second = yield* store
        .exclusive(Effect.sync(() => order.push("second")))
        .pipe(Effect.forkChild({ startImmediately: true }));
      const queued = yield* Effect.promise(() => navigator.locks.query());
      expect(queued.pending?.length).toBe(2);
      yield* Fiber.interrupt(abandoned);
      yield* Deferred.succeed(releaseFirst, undefined);
      yield* Fiber.join(first);
      yield* Fiber.join(second);

      expect(order).toEqual(["first:start", "first:end", "second"]);
      const reacquired = yield* Effect.promise(() =>
        navigator.locks.request(
          WEB_RELAY_SESSION_STORAGE_KEY,
          { signal: AbortSignal.timeout(2_000) },
          () => true,
        ),
      );
      expect(reacquired).toBe(true);
    }).pipe(Effect.provide(layerWebRelaySessionStore), Effect.runPromise);
  });
});
