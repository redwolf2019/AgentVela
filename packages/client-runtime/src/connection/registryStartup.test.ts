import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as Persistence from "../platform/persistence.ts";
import { BearerConnectionProfile } from "./catalog.ts";
import {
  BearerConnectionTarget,
  ConnectionTransientError,
  PrimaryConnectionTarget,
} from "./model.ts";
import * as ConnectionProfileStore from "./profileStore.ts";
import { loadInitialPersistedCatalog } from "./registryStartup.ts";

const PRIMARY_TARGET = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("env-primary"),
  label: "Primary",
  httpBaseUrl: "http://127.0.0.1:3773",
  wsBaseUrl: "ws://127.0.0.1:3773",
});

const BEARER_TARGET = new BearerConnectionTarget({
  environmentId: EnvironmentId.make("env-bearer"),
  label: "Bearer",
  connectionId: "conn-bearer",
});

const BEARER_PROFILE = new BearerConnectionProfile({
  connectionId: BEARER_TARGET.connectionId,
  environmentId: BEARER_TARGET.environmentId,
  label: BEARER_TARGET.label,
  httpBaseUrl: "https://bearer.example.test",
  wsBaseUrl: "wss://bearer.example.test",
});

describe("loadInitialPersistedCatalog", () => {
  it.effect("starts empty when persisted targets storage fails at boot", () =>
    Effect.gen(function* () {
      const catalog = yield* loadInitialPersistedCatalog.pipe(
        Effect.provide(
          Layer.merge(
            Layer.succeed(Persistence.ConnectionTargetStore, {
              list: Effect.fail(
                new Persistence.ConnectionPersistenceError({
                  operation: "list-targets",
                  message: "IndexedDB upgrade blocked by another tab.",
                }),
              ),
              listDisabled: Effect.succeed([]),
              listLastConnectedRoutes: Effect.succeed(new Map()),
            }),
            Layer.succeed(ConnectionProfileStore.ConnectionProfileStore, {
              get: () => Effect.succeedNone,
              put: () => Effect.void,
              remove: () => Effect.void,
            }),
          ),
        ),
      );
      expect(catalog.entries.size).toBe(0);
      expect(catalog.persistedEnvironmentIds.size).toBe(0);
    }),
  );

  it.effect("preserves saved environments when loading last-connected route hints fails", () =>
    Effect.gen(function* () {
      const catalog = yield* loadInitialPersistedCatalog.pipe(
        Effect.provide(
          Layer.merge(
            Layer.succeed(Persistence.ConnectionTargetStore, {
              list: Effect.succeed([PRIMARY_TARGET]),
              listDisabled: Effect.succeed([]),
              listLastConnectedRoutes: Effect.fail(
                new Persistence.ConnectionPersistenceError({
                  operation: "list-targets",
                  message: "corrupt route hint",
                }),
              ),
            }),
            Layer.succeed(ConnectionProfileStore.ConnectionProfileStore, {
              get: () => Effect.succeedNone,
              put: () => Effect.void,
              remove: () => Effect.void,
            }),
          ),
        ),
      );
      expect(catalog.entries.get(PRIMARY_TARGET.environmentId)?.target).toEqual(PRIMARY_TARGET);
      expect(catalog.lastConnectedRoutes.size).toBe(0);
    }),
  );

  it.effect("degrades to missing profile when reading a persisted profile fails at boot", () =>
    Effect.gen(function* () {
      const catalog = yield* loadInitialPersistedCatalog.pipe(
        Effect.provide(
          Layer.merge(
            Layer.succeed(Persistence.ConnectionTargetStore, {
              list: Effect.succeed([PRIMARY_TARGET, BEARER_TARGET]),
              listDisabled: Effect.succeed([]),
              listLastConnectedRoutes: Effect.succeed(new Map()),
            }),
            Layer.succeed(ConnectionProfileStore.ConnectionProfileStore, {
              get: (id) =>
                id === BEARER_PROFILE.connectionId
                  ? Effect.fail(
                      new ConnectionTransientError({
                        reason: "remote-unavailable",
                        detail: "profile read failed",
                      }),
                    )
                  : Effect.succeedNone,
              put: () => Effect.void,
              remove: () => Effect.void,
            }),
          ),
        ),
      );
      expect(catalog.entries.get(PRIMARY_TARGET.environmentId)?.target).toEqual(PRIMARY_TARGET);
      expect(Option.isNone(catalog.entries.get(BEARER_TARGET.environmentId)!.profile)).toBe(true);
    }),
  );
});
