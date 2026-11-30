import {
  LOCAL_USAGE_METHODS,
  type EnvironmentId,
  type LocalUsageScanInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { RpcPermissionGuard, runStreamGuarded } from "./client.ts";
import { runStreamInEnvironment } from "../state/environmentStreams.ts";
import { createCommandPermissions } from "../state/commandPermissions.ts";
import {
  collectLocalUsage,
  collectLocalUsagePrices,
  type LocalUsageSnapshot,
} from "../state/localUsageData.ts";

type CachedSnapshot = LocalUsageSnapshot & { readonly range: LocalUsageScanInput };
type SnapshotCache = (id: EnvironmentId) => Atom.Writable<CachedSnapshot | null>;

function scanAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  cached: SnapshotCache,
) {
  return Atom.family((key: string) => {
    const target = JSON.parse(key) as { environmentId: EnvironmentId; range: LocalUsageScanInput };
    return runtime
      .atom(
        Effect.gen(function* () {
          const registry = yield* AtomRegistry.AtomRegistry;
          yield* createCommandPermissions(runtime, LOCAL_USAGE_METHODS.scan).authorize(
            registry,
            target.environmentId,
            target.range,
          );
          const result = yield* collectLocalUsage(
            runStreamInEnvironment(
              target.environmentId,
              runStreamGuarded(LOCAL_USAGE_METHODS.scan, target.range),
            ),
          ).pipe(
            Effect.provideService(RpcPermissionGuard, {
              authorize: (id, method, input) =>
                createCommandPermissions(runtime, method).authorize(registry, id, input),
            }),
          );
          registry.set(cached(target.environmentId), { ...result, range: target.range });
          return result;
        }),
      )
      .pipe(Atom.setIdleTTL(0));
  });
}

function priceAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return Atom.family((key: string) => {
    const target = JSON.parse(key) as { environmentId: EnvironmentId; refresh: boolean };
    return runtime
      .atom(
        Effect.gen(function* () {
          const registry = yield* AtomRegistry.AtomRegistry;
          yield* createCommandPermissions(runtime, LOCAL_USAGE_METHODS.prices).authorize(
            registry,
            target.environmentId,
            { refresh: target.refresh },
          );
          return yield* collectLocalUsagePrices(
            runStreamInEnvironment(
              target.environmentId,
              runStreamGuarded(LOCAL_USAGE_METHODS.prices, { refresh: target.refresh }),
            ),
          ).pipe(
            Effect.provideService(RpcPermissionGuard, {
              authorize: (id, method, input) =>
                createCommandPermissions(runtime, method).authorize(registry, id, input),
            }),
          );
        }),
      )
      .pipe(Atom.setIdleTTL(0));
  });
}

export function createLocalUsageAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  const permissions = createCommandPermissions(runtime, LOCAL_USAGE_METHODS.scan);
  const cached = Atom.family((_id: EnvironmentId) =>
    Atom.make<CachedSnapshot | null>(null).pipe(Atom.setIdleTTL(5 * 60_000)),
  );
  const scan = scanAtoms(runtime, cached);
  const prices = priceAtoms(runtime);
  return {
    permissionAtom: permissions.permissionAtom,
    cachedSnapshotAtom: cached,
    scanAtom: (environmentId: EnvironmentId, range: LocalUsageScanInput, revision: number) =>
      scan(JSON.stringify({ environmentId, range, revision })),
    pricesAtom: (environmentId: EnvironmentId, refresh: boolean, revision: number) =>
      prices(JSON.stringify({ environmentId, refresh, revision })),
  };
}
