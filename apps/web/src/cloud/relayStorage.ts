import { RelayConfig, RelaySessionStorage } from "@t3tools/client-runtime/relay";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const WEB_RELAY_URL_STORAGE_KEY = "agentvela.relay.url";
export const WEB_RELAY_SESSION_STORAGE_KEY = "agentvela.relay.session";

const decodeStoredSession = Schema.decodeUnknownEffect(
  Schema.fromJsonString(RelaySessionStorage.StoredRelaySession),
);
const encodeStoredSession = Schema.encodeEffect(
  Schema.fromJsonString(RelaySessionStorage.StoredRelaySession),
);

function getWebStorage(): Storage | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readStorageItem(key: string): string | null {
  const storage = getWebStorage();
  if (!storage) {
    return null;
  }
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorageItem(key: string, value: string): void {
  const storage = getWebStorage();
  if (!storage) {
    return;
  }
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore quota / private-browsing storage errors.
  }
}

function removeStorageItem(key: string): void {
  const storage = getWebStorage();
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage access errors.
  }
}

export const layerWebRelayConfigStorage: Layer.Layer<RelayConfig.RelayConfigStorage> =
  Layer.succeed(
    RelayConfig.RelayConfigStorage,
    RelayConfig.RelayConfigStorage.of({
      load: Effect.sync(() => Option.fromNullishOr(readStorageItem(WEB_RELAY_URL_STORAGE_KEY))),
      save: Effect.fn("web.relayConfigStorage.save")((relayUrl) =>
        Effect.sync(() => {
          writeStorageItem(WEB_RELAY_URL_STORAGE_KEY, relayUrl);
        }),
      ),
      clear: Effect.sync(() => {
        removeStorageItem(WEB_RELAY_URL_STORAGE_KEY);
      }),
    }),
  );

function acquireWebLock(locks: LockManager): Effect.Effect<() => void> {
  return Effect.callback<() => void>((resume, signal) => {
    let release: (() => void) | null = null;
    locks
      .request(
        WEB_RELAY_SESSION_STORAGE_KEY,
        { signal },
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
            if (signal.aborted) resolve();
            else resume(Effect.succeed(resolve));
          }),
      )
      .catch((cause: unknown) => {
        if (signal.aborted) return;
        resume(
          Effect.logWarning("Web Locks request failed; refreshing without a cross-tab lock.", {
            cause,
          }).pipe(Effect.as(() => {})),
        );
      });
    return Effect.sync(() => release?.());
  });
}

// Web Locks only exist in secure contexts; plain-HTTP LAN origins fall back to in-tab ordering.
function exclusiveAcrossTabs<A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> {
  if (typeof navigator === "undefined" || !("locks" in navigator)) return effect;
  const locks = navigator.locks;
  return Effect.uninterruptibleMask((restore) =>
    restore(acquireWebLock(locks)).pipe(
      Effect.flatMap((release) => restore(effect).pipe(Effect.ensuring(Effect.sync(release)))),
    ),
  );
}

function writeSessionItem(encoded: string) {
  const storage = getWebStorage();
  if (storage === null) {
    return Effect.fail(
      new RelaySessionStorage.RelaySessionStoreWriteError({ cause: "localStorage is unavailable" }),
    );
  }
  return Effect.try({
    try: () => storage.setItem(WEB_RELAY_SESSION_STORAGE_KEY, encoded),
    catch: (cause) => new RelaySessionStorage.RelaySessionStoreWriteError({ cause }),
  });
}

export const layerWebRelaySessionStore: Layer.Layer<RelaySessionStorage.RelaySessionStore> =
  Layer.succeed(
    RelaySessionStorage.RelaySessionStore,
    RelaySessionStorage.RelaySessionStore.of({
      load: Effect.sync(() => readStorageItem(WEB_RELAY_SESSION_STORAGE_KEY)).pipe(
        Effect.flatMap((raw) =>
          raw === null
            ? Effect.succeed(Option.none<RelaySessionStorage.StoredRelaySession>())
            : decodeStoredSession(raw).pipe(
                Effect.asSome,
                Effect.catch(() =>
                  Effect.sync(() => {
                    removeStorageItem(WEB_RELAY_SESSION_STORAGE_KEY);
                    return Option.none<RelaySessionStorage.StoredRelaySession>();
                  }),
                ),
              ),
        ),
      ),
      save: Effect.fn("web.relaySessionStore.save")((session) =>
        encodeStoredSession(session).pipe(
          Effect.mapError(
            (cause) => new RelaySessionStorage.RelaySessionStoreWriteError({ cause }),
          ),
          Effect.flatMap(writeSessionItem),
        ),
      ),
      clear: Effect.sync(() => {
        removeStorageItem(WEB_RELAY_SESSION_STORAGE_KEY);
      }),
      exclusive: exclusiveAcrossTabs,
    }),
  );
