import { requestGuarded, runStreamGuarded } from "@t3tools/client-runtime/rpc";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import {
  GOOGLE_TRANSLATION_DESTINATION,
  TextGeneratorError,
  WS_METHODS,
  type TranslateChatTextInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { connectionAtomRuntime } from "../connection/runtime";

export const translateChatText = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile:server:translate-chat-text",
  tag: WS_METHODS.serverTranslateChatText,
  execute: ({
    onProgress,
    ...passage
  }: TranslateChatTextInput & {
    readonly onProgress?: (text: string) => void;
  }) => {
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
