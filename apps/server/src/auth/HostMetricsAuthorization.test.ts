import { it, expect } from "@effect/vitest";
import {
  AuthDiagnosticsReadScope,
  AuthOrchestrationReadScope,
  WS_METHODS,
  WsRpcGroup,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as RpcAuthorization from "./RpcAuthorization.ts";

const group = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (
      tag,
    ): tag is Exclude<
      keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
      typeof WS_METHODS.serverGetHostResources
    > => tag !== WS_METHODS.serverGetHostResources,
  ),
);
const snapshot = {
  sampledAt: 0,
  cpuUtilization: 0.5,
  cpuCount: 2,
  totalMemoryBytes: 100,
  availableMemoryBytes: 50,
};
const handlers = group.toLayerHandler(WS_METHODS.serverGetHostResources, () =>
  Effect.succeed(snapshot),
);

it.effect(
  "keeps load balancing readable but restricts mounted volumes and network details to diagnostics",
  () =>
    Effect.gen(function* () {
      const reader = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([AuthOrchestrationReadScope]))),
      );
      expect(yield* reader[WS_METHODS.serverGetHostResources]({})).toEqual(snapshot);
      expect(
        yield* reader[WS_METHODS.serverGetHostResources]({ metrics: { cwd: "/work" } }).pipe(
          Effect.flip,
        ),
      ).toMatchObject({ requiredPermission: AuthDiagnosticsReadScope });
      const diagnostics = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([AuthDiagnosticsReadScope]))),
      );
      expect(
        yield* diagnostics[WS_METHODS.serverGetHostResources]({ metrics: { cwd: "/work" } }),
      ).toEqual(snapshot);
    }),
);
