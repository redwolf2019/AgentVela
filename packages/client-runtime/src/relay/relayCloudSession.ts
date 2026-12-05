import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { ConnectionAttemptError } from "../connection/model.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import { mapSelfHostedRelayError } from "./relayErrors.ts";
import { RelayAuthSession, relayAccountKey } from "./relaySession.ts";

export const layerCloudSessionFromRelayAuth = Layer.effect(
  ClientCapabilities.CloudSession,
  Effect.gen(function* () {
    const session = yield* RelayAuthSession;
    // Reference identity must remain stable across token refreshes for RemoteEnvironmentAuthorization.
    let cachedIdentity: {
      readonly key: string;
      readonly value: ClientCapabilities.CloudSessionIdentity;
    } | null = null;

    return ClientCapabilities.CloudSession.of({
      identity: SubscriptionRef.get(session.state).pipe(
        Effect.map((current) => {
          const key = relayAccountKey(current);
          if (key === null) {
            cachedIdentity = null;
            return Option.none();
          }
          if (cachedIdentity?.key !== key) {
            cachedIdentity = { key, value: { accountId: key } };
          }
          return Option.some(cachedIdentity.value);
        }),
      ),
      clerkToken: session.getValidAccessToken().pipe(
        Effect.map((token) => token.accessToken),
        Effect.mapError((error): ConnectionAttemptError => mapSelfHostedRelayError(error)),
      ),
    });
  }),
);
