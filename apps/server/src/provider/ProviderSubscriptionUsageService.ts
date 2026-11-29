import {
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderAuth,
  ServerQueryProviderUsageError,
  type ServerProviderSubscriptionUsage,
  type ServerQueryProviderUsageResult,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ProviderInstanceRegistry from "./ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "./ProviderRegistry.ts";
import {
  computeUsageCooldown,
  hasAccountIdentityChanged,
  isoFromMs,
  mergeManualSubscriptionUsageResult,
  mergePassiveSubscriptionUsage,
} from "./providerSubscriptionUsageMerge.ts";

interface InstanceUsageState {
  readonly instance: ProviderInstance;
  readonly cached?: ServerProviderSubscriptionUsage | undefined;
  readonly cooldownUntilMs: number;
  readonly failureStreak: number;
  readonly inFlight?: Deferred.Deferred<ServerQueryProviderUsageResult, never> | undefined;
}

type UsageClaimDecision =
  | {
      readonly kind: "wait";
      readonly completion: Deferred.Deferred<ServerQueryProviderUsageResult, never>;
    }
  | { readonly kind: "cached"; readonly usage: ServerProviderSubscriptionUsage }
  | {
      readonly kind: "run";
      readonly completion: Deferred.Deferred<ServerQueryProviderUsageResult, never>;
    };

function deleteMapKey<K, V>(ref: Ref.Ref<ReadonlyMap<K, V>>, key: K): Effect.Effect<boolean> {
  return Ref.modify(ref, (current) => {
    if (!current.has(key)) return [false, current] as const;
    const next = new Map(current);
    next.delete(key);
    return [true, next] as const;
  });
}

export class ProviderSubscriptionUsageService extends Context.Service<
  ProviderSubscriptionUsageService,
  {
    readonly queryUsage: (
      instanceId: ProviderInstanceId,
    ) => Effect.Effect<ServerQueryProviderUsageResult, ServerQueryProviderUsageError>;
  }
>()("t3/provider/ProviderSubscriptionUsageService") {}

export const layer = Layer.effect(
  ProviderSubscriptionUsageService,
  Effect.gen(function* () {
    const instanceRegistry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
    const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
    const serviceScope = yield* Effect.scope;
    const syncSemaphore = yield* Semaphore.make(1);

    const statesRef = yield* Ref.make<ReadonlyMap<ProviderInstanceId, InstanceUsageState>>(
      new Map(),
    );
    const lastAuthRef = yield* Ref.make<ReadonlyMap<ProviderInstanceId, ServerProviderAuth>>(
      new Map(),
    );
    const passiveFibersRef = yield* Ref.make<
      ReadonlyMap<
        ProviderInstanceId,
        { readonly instance: ProviderInstance; readonly fiber: Fiber.Fiber<void> }
      >
    >(new Map());

    const handlePassiveUpdate = Effect.fn("ProviderSubscriptionUsageService.handlePassiveUpdate")(
      function* (instance: ProviderInstance, update: ServerProviderSubscriptionUsage) {
        if ((yield* instanceRegistry.getInstance(instance.instanceId)) !== instance) return;
        const merged = yield* Ref.modify(statesRef, (current) => {
          const prev = current.get(instance.instanceId);
          if (prev && prev.instance !== instance) {
            return [undefined, current] as const;
          }
          const nextUsage = mergePassiveSubscriptionUsage(prev?.cached, update);
          const nextMap = new Map(current);
          nextMap.set(instance.instanceId, {
            instance,
            cached: nextUsage,
            cooldownUntilMs: prev?.cooldownUntilMs ?? 0,
            failureStreak: prev?.failureStreak ?? 0,
            ...(prev?.inFlight ? { inFlight: prev.inFlight } : {}),
          });
          return [nextUsage, nextMap] as const;
        });
        if (merged && (yield* instanceRegistry.getInstance(instance.instanceId)) === instance) {
          yield* providerRegistry.setProviderSubscriptionUsage({
            instanceId: instance.instanceId,
            usage: merged,
          });
        }
      },
    );

    const syncProviderSnapshots = Effect.fn(
      "ProviderSubscriptionUsageService.syncProviderSnapshots",
    )(function* (providers: ReadonlyArray<ServerProvider>) {
      const clearIds: ProviderInstanceId[] = [];
      for (const provider of providers) {
        if (!provider.enabled || provider.auth.status === "unauthenticated") {
          yield* deleteMapKey(lastAuthRef, provider.instanceId);
          yield* deleteMapKey(statesRef, provider.instanceId);
          continue;
        }
        const identityChanged = yield* Ref.modify(lastAuthRef, (current) => {
          const prev = current.get(provider.instanceId);
          const changed = hasAccountIdentityChanged(prev, provider.auth);
          const nextAuth = changed
            ? provider.auth
            : provider.auth.status === "authenticated"
              ? provider.auth
              : (prev ?? provider.auth);
          if (prev === nextAuth) return [false, current] as const;
          const next = new Map(current);
          next.set(provider.instanceId, nextAuth);
          return [changed, next] as const;
        });
        if (identityChanged) {
          const hadState = yield* deleteMapKey(statesRef, provider.instanceId);
          if (hadState || provider.subscriptionUsage !== undefined) {
            clearIds.push(provider.instanceId);
          }
        }
      }
      for (const instanceId of clearIds) {
        yield* providerRegistry.setProviderSubscriptionUsage({ instanceId, usage: null });
      }
    });

    const syncInstances = syncSemaphore.withPermits(1)(
      Effect.gen(function* () {
        const instances = yield* instanceRegistry.listInstances;
        const byId = new Map(instances.map((instance) => [instance.instanceId, instance] as const));
        const previousFibers = yield* Ref.get(passiveFibersRef);
        const nextFibers = new Map<
          ProviderInstanceId,
          { readonly instance: ProviderInstance; readonly fiber: Fiber.Fiber<void> }
        >();
        const staleIds: ProviderInstanceId[] = [];

        for (const [instanceId, entry] of previousFibers) {
          if (byId.get(instanceId) === entry.instance) {
            nextFibers.set(instanceId, entry);
          } else {
            yield* Fiber.interrupt(entry.fiber);
            staleIds.push(instanceId);
          }
        }
        yield* Ref.update(statesRef, (current) => {
          const next = new Map(current);
          let changed = false;
          for (const [instanceId, state] of current) {
            if (byId.get(instanceId) !== state.instance) {
              next.delete(instanceId);
              if (!staleIds.includes(instanceId)) staleIds.push(instanceId);
              changed = true;
            }
          }
          return changed ? next : current;
        });
        if (staleIds.length > 0) {
          yield* Ref.update(lastAuthRef, (current) => {
            const next = new Map(current);
            let changed = false;
            for (const instanceId of staleIds) {
              if (next.delete(instanceId)) changed = true;
            }
            return changed ? next : current;
          });
        }
        for (const instanceId of staleIds) {
          yield* providerRegistry.setProviderSubscriptionUsage({ instanceId, usage: null });
        }
        for (const [instanceId, instance] of byId) {
          if (nextFibers.has(instanceId) || !instance.passiveSubscriptionUsage) continue;
          const fiber = yield* Stream.runForEach(instance.passiveSubscriptionUsage, (update) =>
            handlePassiveUpdate(instance, update),
          ).pipe(Effect.ignoreCause({ log: true }), Effect.forkIn(serviceScope));
          nextFibers.set(instanceId, { instance, fiber });
        }
        yield* Ref.set(passiveFibersRef, nextFibers);
      }),
    );

    const instanceChanges = yield* instanceRegistry.subscribeChanges;
    yield* syncInstances;
    yield* Stream.runForEach(Stream.fromSubscription(instanceChanges), () =>
      syncInstances.pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.logError("subscription usage instance sync failed", {
                cause: Cause.pretty(cause),
              }),
        ),
      ),
    ).pipe(Effect.forkScoped);

    yield* Stream.runForEach(providerRegistry.streamChanges, syncProviderSnapshots).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logError("subscription usage snapshot sync failed", {
              cause: Cause.pretty(cause),
            }),
      ),
      Effect.forkIn(serviceScope, { startImmediately: true }),
    );
    yield* providerRegistry.getProviders.pipe(Effect.flatMap(syncProviderSnapshots));

    const runManualQuery = Effect.fn("ProviderSubscriptionUsageService.runManualQuery")(function* (
      instance: ProviderInstance,
      completion: Deferred.Deferred<ServerQueryProviderUsageResult, never>,
    ) {
      const outcome = yield* (instance.querySubscriptionUsage ?? Effect.die("missing query")).pipe(
        Effect.exit,
      );
      if (outcome._tag === "Failure" && Cause.hasInterruptsOnly(outcome.cause)) {
        return yield* Effect.interrupt;
      }
      const nowMs = yield* Clock.currentTimeMillis;
      const checkedAt = isoFromMs(nowMs);
      const raw: ServerProviderSubscriptionUsage =
        outcome._tag === "Success"
          ? outcome.value
          : {
              checkedAt,
              source: "manual",
              windows: [],
              unavailable: {
                reason: "probeFailed",
                message: "Subscription usage check failed unexpectedly.",
              },
            };

      const [committed, resultUsage] = yield* Ref.modify(
        statesRef,
        (
          current,
        ): readonly [
          readonly [boolean, ServerProviderSubscriptionUsage],
          ReadonlyMap<ProviderInstanceId, InstanceUsageState>,
        ] => {
          const prev = current.get(instance.instanceId);
          if (prev?.instance !== instance || prev.inFlight !== completion) {
            return [[false, raw], current];
          }
          const { cooldownMs, failureStreak } = computeUsageCooldown(raw, prev.failureStreak);
          const cooldownUntilMs = nowMs + cooldownMs;
          const merged = mergeManualSubscriptionUsageResult(
            prev.cached,
            raw,
            isoFromMs(cooldownUntilMs),
          );
          const nextMap = new Map(current);
          nextMap.set(instance.instanceId, {
            instance,
            cached: merged,
            cooldownUntilMs,
            failureStreak,
          });
          return [[true, merged], nextMap];
        },
      );
      if (committed && (yield* instanceRegistry.getInstance(instance.instanceId)) === instance) {
        yield* providerRegistry.setProviderSubscriptionUsage({
          instanceId: instance.instanceId,
          usage: resultUsage,
        });
      }
      yield* Deferred.succeed(completion, {
        instanceId: instance.instanceId,
        usage: resultUsage,
        cached: false,
      });
    });

    const queryUsage = Effect.fn("ProviderSubscriptionUsageService.queryUsage")(function* (
      instanceId: ProviderInstanceId,
    ) {
      const instance = yield* instanceRegistry.getInstance(instanceId);
      if (!instance) {
        return yield* new ServerQueryProviderUsageError({
          instanceId,
          detail: `Provider instance '${instanceId}' was not found.`,
        });
      }
      if (!instance.enabled || !instance.querySubscriptionUsage) {
        const checkedAt = DateTime.formatIso(yield* DateTime.now);
        return {
          instanceId,
          usage: {
            checkedAt,
            source: "manual",
            windows: [],
            unavailable: {
              reason: "unsupported",
              message: instance.enabled
                ? "This provider does not support subscription usage queries."
                : "Provider instance is disabled in settings.",
            },
          },
          cached: false,
        } satisfies ServerQueryProviderUsageResult;
      }

      const nowMs = yield* Clock.currentTimeMillis;
      const claim = yield* Effect.uninterruptible(
        Effect.gen(function* () {
          const completion = yield* Deferred.make<ServerQueryProviderUsageResult, never>();
          const decision = yield* Ref.modify(
            statesRef,
            (
              current,
            ): readonly [
              UsageClaimDecision,
              ReadonlyMap<ProviderInstanceId, InstanceUsageState>,
            ] => {
              const prev = current.get(instanceId);
              const active = prev?.instance === instance ? prev : undefined;
              if (active?.inFlight) {
                return [{ kind: "wait", completion: active.inFlight }, current];
              }
              if (active?.cached && nowMs < active.cooldownUntilMs) {
                return [
                  {
                    kind: "cached",
                    usage: {
                      ...active.cached,
                      cooldownUntil: isoFromMs(active.cooldownUntilMs),
                    },
                  },
                  current,
                ];
              }
              const nextMap = new Map(current);
              nextMap.set(instanceId, {
                instance,
                ...(active?.cached ? { cached: active.cached } : {}),
                cooldownUntilMs: active?.cooldownUntilMs ?? 0,
                failureStreak: active?.failureStreak ?? 0,
                inFlight: completion,
              });
              return [{ kind: "run", completion }, nextMap];
            },
          );
          if (decision.kind === "run") {
            yield* runManualQuery(instance, decision.completion).pipe(
              Effect.onExit((exit) =>
                Effect.gen(function* () {
                  yield* Ref.update(statesRef, (current) => {
                    const state = current.get(instanceId);
                    if (!state || state.inFlight !== decision.completion) return current;
                    const next = new Map(current);
                    const { inFlight: _inFlight, ...rest } = state;
                    next.set(instanceId, rest);
                    return next;
                  });
                  if (!Exit.isSuccess(exit)) {
                    yield* Deferred.interrupt(decision.completion).pipe(Effect.asVoid);
                  }
                }),
              ),
              Effect.forkIn(serviceScope, { startImmediately: true }),
            );
          }
          return decision;
        }),
      );

      if (claim.kind === "cached") {
        return {
          instanceId,
          usage: claim.usage,
          cached: true,
        } satisfies ServerQueryProviderUsageResult;
      }
      return yield* Deferred.await(claim.completion);
    });

    return ProviderSubscriptionUsageService.of({ queryUsage });
  }),
);
