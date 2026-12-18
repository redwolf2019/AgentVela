import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  TranslateChatTextInput,
  TranslationText,
  TranslationTextChunk,
} from "./chatTranslation.ts";
import {
  ListTextGeneratorModelsInput,
  ListTextGeneratorModelsResult,
  TextGeneratorError,
} from "./settings.ts";

export const TEXT_GENERATOR_METHODS = {
  serverListTextGeneratorModels: "server.listTextGeneratorModels",
  serverTranslateChatText: "server.translateChatText",
  serverTranslateChatTextStream: "server.translateChatTextStream",
} as const;

const error = Schema.Union([TextGeneratorError, EnvironmentAuthorizationError]);
export const TextGeneratorRpcGroup = RpcGroup.make(
  Rpc.make(TEXT_GENERATOR_METHODS.serverListTextGeneratorModels, {
    payload: ListTextGeneratorModelsInput,
    success: ListTextGeneratorModelsResult,
    error,
  }),
  Rpc.make(TEXT_GENERATOR_METHODS.serverTranslateChatText, {
    payload: TranslateChatTextInput,
    success: TranslationText,
    error,
  }),
  Rpc.make(TEXT_GENERATOR_METHODS.serverTranslateChatTextStream, {
    payload: TranslateChatTextInput,
    success: TranslationTextChunk,
    error,
    stream: true,
  }),
);
