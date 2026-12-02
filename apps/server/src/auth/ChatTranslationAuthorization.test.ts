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
import * as RpcAuthorization from "./RpcAuthorization.ts";

it.effect("denies translation when either thread reading or model operation is missing", () =>
  Effect.gen(function* () {
    const method = WS_METHODS.serverTranslateChatText;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES, typeof method> =>
          tag !== method,
      ),
    );
    const handlers = group.toLayerHandler(method, () => Effect.succeed("translated"));
    const input = { text: "hello", targetLanguage: "zh", destination: "translator" };
    for (const [held, missing] of [
      [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
      [AuthOrchestrationOperateScope, AuthOrchestrationReadScope],
    ] as const) {
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([held]))),
      );
      expect(yield* client[method](input).pipe(Effect.flip)).toMatchObject({
        requiredPermission: missing,
      });
    }
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.merge(
          handlers,
          RpcAuthorization.layer([AuthOrchestrationReadScope, AuthOrchestrationOperateScope]),
        ),
      ),
    );
    expect(yield* client[method](input)).toBe("translated");
  }).pipe(Effect.scoped),
);
