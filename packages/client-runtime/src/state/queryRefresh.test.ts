import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Atom, AtomRegistry } from "effect/reactivity";
import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type * as RpcSession from "../rpc/session.ts";
import { createEnvironmentQueryAtomFamily } from "./runtime.ts";

const target = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("metrics"),
  label: "Metrics",
  httpBaseUrl: "https://metrics.test",
  wsBaseUrl: "wss://metrics.test",
});

const queryRuntime = Effect.gen(function* () {
  const state = yield* SubscriptionRef.make<SupervisorConnectionState>({
    ...AVAILABLE_CONNECTION_STATE,
    phase: "connected",
    desired: true,
  });
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target,
    state,
    session: yield* SubscriptionRef.make(Option.some({} as RpcSession.RpcSession)),
    prepared: yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(Option.none()),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  });
  const registry = {
    run: (_id, effect) =>
      Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    followStream: (_id, stream) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    stateChanges: () => SubscriptionRef.changes(state),
  } satisfies Pick<
    EnvironmentRegistry.EnvironmentRegistry["Service"],
    "run" | "followStream" | "stateChanges"
  >;
  return Atom.runtime(
    Layer.succeed(
      EnvironmentRegistry.EnvironmentRegistry,
      registry as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"],
    ),
  );
});

it.effect("lets a slow query settle before scheduling its next periodic refresh", () =>
  Effect.gen(function* () {
    vi.useFakeTimers();
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    let reads = 0;
    const query = createEnvironmentQueryAtomFamily(yield* queryRuntime, {
      label: "test:slow-host-metrics",
      refreshIntervalMs: 2000,
      idleTtlMs: 0,
      execute: () =>
        Effect.gen(function* () {
          reads++;
          yield* Deferred.succeed(started, undefined);
          yield* Deferred.await(release);
          return reads;
        }),
    })({ environmentId: target.environmentId, input: undefined });
    const registry = AtomRegistry.make();
    const unmount = registry.mount(query);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        unmount();
        registry.dispose();
      }),
    );
    yield* Deferred.await(started);
    yield* Effect.promise(() => vi.advanceTimersByTimeAsync(4000));
    expect(reads).toBe(1);
    yield* Deferred.succeed(release, undefined);
    expect(yield* AtomRegistry.getResult(registry, query, { suspendOnWaiting: true })).toBe(1);
    yield* Effect.promise(() => vi.advanceTimersByTimeAsync(2000));
    expect(reads).toBe(2);
  }),
);
