import { requestGuarded, runStreamGuarded } from "@t3tools/client-runtime/rpc";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import {
  GOOGLE_TRANSLATION_DESTINATION,
  TextGeneratorError,
  WS_METHODS,
  type EnvironmentId,
  type TranslateChatTextInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "~/connection/runtime";
import { isElectron } from "~/env";
import { environmentPresentations } from "./presentation";
import { localEnvironmentIdAtom } from "./primaryEnvironment";
import { serverEnvironment } from "./server";
import { environmentSession } from "./session";

export interface TranslationRoute {
  host: EnvironmentId;
  hostSession: string;
  source: EnvironmentId;
  sourceSession: string;
}

export const translationSessionAtom = Atom.family(
  (id: EnvironmentId | null): Atom.Atom<string | null> =>
    Atom.make((get) => {
      if (
        !id ||
        get(environmentPresentations.connectionPhaseAtom(id)) !== "connected" ||
        !get(serverEnvironment.configValueAtom(id))?.chatTranslationAvailable ||
        !get(translateChatText.permissionAtom(id))
      )
        return null;
      return get(environmentSession.sessionStateValueAtom(id))?.sessionId ?? null;
    }),
);

export const translateChatText = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:server:translate-chat-text",
  tag: WS_METHODS.serverTranslateChatText,
  execute: (
    {
      route,
      onProgress,
      ...passage
    }: TranslateChatTextInput & {
      route: TranslationRoute;
      onProgress?: (text: string) => void;
    },
    registry,
    host,
  ) => {
    if (
      !isElectron ||
      host !== route.host ||
      host !== registry.get(localEnvironmentIdAtom) ||
      registry.get(translationSessionAtom(host)) !== route.hostSession ||
      registry.get(translationSessionAtom(route.source)) !== route.sourceSession
    ) {
      return Effect.fail(
        new TextGeneratorError({
          detail: "Translation access changed. Reopen the reply to try again.",
        }),
      );
    }
    if (passage.destination === GOOGLE_TRANSLATION_DESTINATION) {
      return requestGuarded(WS_METHODS.serverTranslateChatText, passage);
    }
    return Effect.suspend(() => {
      let accumulated = "";
      return runStreamGuarded(WS_METHODS.serverTranslateChatTextStream, passage).pipe(
        Stream.runForEach((chunk) =>
          Effect.sync(() => {
            accumulated += chunk;
            onProgress?.(accumulated);
          }),
        ),
        Effect.flatMap(() =>
          accumulated.trim()
            ? Effect.succeed(accumulated)
            : Effect.fail(
                new TextGeneratorError({
                  detail: "Translation failed. Check the model settings or try again.",
                }),
              ),
        ),
      );
    });
  },
});
