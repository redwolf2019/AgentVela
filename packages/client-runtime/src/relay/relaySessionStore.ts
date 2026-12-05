import { RelayUserRecord } from "@t3tools/contracts/agentVelaRelay";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

export const StoredRelaySession = Schema.Struct({
  relayUrl: Schema.String,
  user: RelayUserRecord,
  accessToken: Schema.String,
  accessTokenExpiresAt: Schema.String,
  refreshToken: Schema.String,
  refreshTokenExpiresAt: Schema.String,
});
export type StoredRelaySession = typeof StoredRelaySession.Type;

export class RelaySessionStoreWriteError extends Schema.TaggedError<RelaySessionStoreWriteError>()(
  "RelaySessionStoreWriteError",
  { cause: Schema.Defect() },
) {}

export class RelaySessionStore extends Context.Service<
  RelaySessionStore,
  {
    readonly load: Effect.Effect<Option.Option<StoredRelaySession>>;
    readonly save: (
      session: StoredRelaySession,
    ) => Effect.Effect<void, RelaySessionStoreWriteError>;
    readonly clear: Effect.Effect<void>;
    /** Serializes refreshes across every runtime that shares this store, such as browser tabs. */
    readonly exclusive: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<A, E>;
  }
>()("@t3tools/client-runtime/relay/relaySessionStore") {}

export function layerInMemoryRelaySessionStore(
  initial: StoredRelaySession | null = null,
): Layer.Layer<RelaySessionStore> {
  return Layer.effect(
    RelaySessionStore,
    Effect.gen(function* () {
      const stored = yield* Ref.make(Option.fromNullishOr(initial));
      const lock = yield* Semaphore.make(1);
      return RelaySessionStore.of({
        load: Ref.get(stored),
        save: Effect.fn("RelaySessionStore.save")((session) =>
          Ref.set(stored, Option.some(session)),
        ),
        clear: Ref.set(stored, Option.none()),
        exclusive: lock.withPermits(1),
      });
    }),
  );
}
