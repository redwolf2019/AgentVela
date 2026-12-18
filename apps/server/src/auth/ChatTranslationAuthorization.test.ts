import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  WS_METHODS,
  WsRpcGroup,
} from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as Stream from "effect/Stream";
import * as RpcAuthorization from "./RpcAuthorization.ts";

it.effect("denies translation when either thread reading or model operation is missing", () =>
  Effect.gen(function* () {
    const methods = [
      WS_METHODS.serverTranslateChatText,
      WS_METHODS.serverTranslateChatTextStream,
    ] as const;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<
          keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
          (typeof methods)[number]
        > =>
          tag !== WS_METHODS.serverTranslateChatText &&
          tag !== WS_METHODS.serverTranslateChatTextStream,
      ),
    );
    const handlers = Layer.merge(
      group.toLayerHandler(WS_METHODS.serverTranslateChatText, () => Effect.succeed("translated")),
      group.toLayerHandler(WS_METHODS.serverTranslateChatTextStream, () =>
        Stream.fromArray(["trans", "lated"]),
      ),
    );
    const input = { text: "hello", targetLanguage: "zh", destination: "translator" };
    for (const [held, missing] of [
      [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
      [AuthOrchestrationOperateScope, AuthOrchestrationReadScope],
    ] as const) {
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([held]))),
      );
      expect(
        yield* client[WS_METHODS.serverTranslateChatText](input).pipe(Effect.flip),
      ).toMatchObject({ requiredPermission: missing });
      expect(
        yield* client[WS_METHODS.serverTranslateChatTextStream](input).pipe(
          Stream.runDrain,
          Effect.flip,
        ),
      ).toMatchObject({ requiredPermission: missing });
    }
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.merge(
          handlers,
          RpcAuthorization.layer([AuthOrchestrationReadScope, AuthOrchestrationOperateScope]),
        ),
      ),
    );
    expect(yield* client[WS_METHODS.serverTranslateChatText](input)).toBe("translated");
    expect(
      yield* client[WS_METHODS.serverTranslateChatTextStream](input).pipe(Stream.runCollect),
    ).toEqual(["trans", "lated"]);
  }).pipe(Effect.scoped),
);
