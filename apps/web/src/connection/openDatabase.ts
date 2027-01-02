import * as Effect from "effect/Effect";
import { msg } from "gt-react";

import { m } from "../i18n/messages";

const IDB_BLOCKED_TIMEOUT_MS = 3_000;

export interface OpenConnectionDatabaseInput<E> {
  readonly name: string;
  readonly version: number;
  readonly storeNames: readonly string[];
  readonly queryStoreName: string;
  readonly queryUpdatedIndexName: string;
  readonly blockedTimeoutMs?: number;
  readonly makeError: (cause: unknown) => E;
}

function ensureObjectStores<E>(db: IDBDatabase, input: OpenConnectionDatabaseInput<E>): void {
  for (const name of input.storeNames) {
    if (!db.objectStoreNames.contains(name)) {
      db.createObjectStore(name);
    }
  }
  if (!db.objectStoreNames.contains(input.queryStoreName)) {
    db.createObjectStore(input.queryStoreName).createIndex(input.queryUpdatedIndexName, [
      "environmentId",
      "updatedAt",
      "bytes",
    ]);
  }
}

export function openConnectionDatabase<E>(
  input: OpenConnectionDatabaseInput<E>,
): Effect.Effect<IDBDatabase, E> {
  return Effect.callback<IDBDatabase, E>((resume) => {
    if (typeof indexedDB === "undefined") {
      resume(
        Effect.fail(input.makeError(m(msg("IndexedDB is unavailable in this browser context.")))),
      );
      return;
    }
    let settled = false;
    let blockedTimer: ReturnType<typeof setTimeout> | null = null;
    const clearBlockedTimer = () => {
      if (blockedTimer === null) return;
      clearTimeout(blockedTimer);
      blockedTimer = null;
    };
    const fail = (cause: unknown) => {
      if (settled) return;
      settled = true;
      clearBlockedTimer();
      resume(Effect.fail(input.makeError(cause)));
    };
    try {
      const request = indexedDB.open(input.name, input.version);
      request.addEventListener("upgradeneeded", () => {
        clearBlockedTimer();
        ensureObjectStores(request.result, input);
      });
      request.addEventListener("blocked", () => {
        if (settled || blockedTimer !== null) return;
        blockedTimer = setTimeout(
          () => fail(m(msg("IndexedDB upgrade blocked by another tab."))),
          input.blockedTimeoutMs ?? IDB_BLOCKED_TIMEOUT_MS,
        );
      });
      request.addEventListener("error", () => {
        fail(request.error ?? m(msg("Unknown IndexedDB error")));
      });
      request.addEventListener("success", () => {
        clearBlockedTimer();
        if (settled) {
          request.result.close();
          return;
        }
        settled = true;
        resume(Effect.succeed(request.result));
      });
    } catch (cause) {
      fail(cause);
    }
    return Effect.sync(() => {
      settled = true;
      clearBlockedTimer();
    });
  }).pipe(Effect.withSpan("web.connectionStorage.openDatabase"));
}
