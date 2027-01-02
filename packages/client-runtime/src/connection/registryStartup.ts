import type { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { ConnectionCatalogEntry, ConnectionProfile, ConnectionRoute } from "./catalog.ts";
import * as ConnectionProfileStore from "./profileStore.ts";
import type { ConnectionTarget } from "./model.ts";
import * as Persistence from "../platform/persistence.ts";
import { connectionRouteId, entryWithRoutes } from "./routes.ts";

export interface InitialPersistedCatalog {
  readonly entries: ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>;
  readonly persistedEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly lastConnectedRoutes: ReadonlyMap<EnvironmentId, string>;
}

const emptyCatalog = (): InitialPersistedCatalog => ({
  entries: new Map(),
  persistedEnvironmentIds: new Set(),
  lastConnectedRoutes: new Map(),
});

const loadRoute = Effect.fn("EnvironmentRegistry.loadRoute")(function* (target: ConnectionTarget) {
  const profiles = yield* ConnectionProfileStore.ConnectionProfileStore;
  const profile: Option.Option<ConnectionProfile> =
    target._tag === "BearerConnectionTarget" || target._tag === "SshConnectionTarget"
      ? yield* profiles.get(target.connectionId).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Could not load persisted connection profile.", {
              connectionId: target.connectionId,
              error,
            }).pipe(Effect.as(Option.none<ConnectionProfile>())),
          ),
        )
      : Option.none();
  return { target, profile } satisfies ConnectionRoute;
});

const loadCatalogEntry = Effect.fn("EnvironmentRegistry.loadCatalogEntry")(function* (
  environmentId: EnvironmentId,
  targets: ReadonlyArray<ConnectionTarget>,
  disabledEnvironmentIds: ReadonlySet<EnvironmentId>,
) {
  const loaded = yield* Effect.forEach(targets, loadRoute, { concurrency: "unbounded" });
  const seen = new Set<string>();
  const usable = loaded.filter((route) => {
    const id = connectionRouteId(route.target);
    if (seen.has(id)) return false;
    seen.add(id);
    return !(id.startsWith("learned:") && Option.isNone(route.profile));
  });
  const routes = usable.length > 0 ? usable : loaded.slice(0, 1);
  const first = routes[0]!;
  return [
    environmentId,
    entryWithRoutes(
      {
        target: first.target,
        profile: first.profile,
        enabled: !disabledEnvironmentIds.has(environmentId),
      },
      routes,
    ),
  ] as const;
});

export const loadInitialPersistedCatalog = Effect.gen(function* () {
  const storage = yield* Persistence.ConnectionTargetStore;
  const [persistedTargets, disabledIds, lastConnectedRoutes] = yield* Effect.all([
    storage.list,
    storage.listDisabled,
    storage.listLastConnectedRoutes.pipe(
      Effect.catch((error) =>
        Effect.logWarning("Could not load last connected route hints.", { error }).pipe(
          Effect.as(new Map<EnvironmentId, string>()),
        ),
      ),
    ),
  ]);
  const disabledEnvironmentIds = new Set(disabledIds);
  const routesByEnvironment = new Map<EnvironmentId, Array<ConnectionTarget>>();
  for (const target of persistedTargets) {
    const routes = routesByEnvironment.get(target.environmentId) ?? [];
    routes.push(target);
    routesByEnvironment.set(target.environmentId, routes);
  }
  const entries = new Map(
    yield* Effect.forEach(
      routesByEnvironment,
      ([environmentId, targets]) =>
        loadCatalogEntry(environmentId, targets, disabledEnvironmentIds),
      { concurrency: "unbounded" },
    ),
  );
  return {
    entries,
    persistedEnvironmentIds: new Set(routesByEnvironment.keys()),
    lastConnectedRoutes,
  } satisfies InitialPersistedCatalog;
}).pipe(
  Effect.withSpan("EnvironmentRegistry.loadInitialPersistedCatalog"),
  Effect.catch((error) =>
    Effect.logWarning("Could not load persisted environments; starting empty.", { error }).pipe(
      Effect.as(emptyCatalog()),
    ),
  ),
);
