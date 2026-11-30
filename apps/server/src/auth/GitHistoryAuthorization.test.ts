import { expect, it } from "@effect/vitest";
import {
  AuthFilesystemReadScope,
  AuthSourceControlWriteScope,
  GIT_HISTORY_METHODS,
  GitHistoryRpcGroup,
  RpcScopeAuthorization,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as RpcAuthorization from "./RpcAuthorization.ts";

const group = GitHistoryRpcGroup.middleware(RpcScopeAuthorization);
const handlers = group.toLayer({
  "git.history.repository": () =>
    Effect.succeed({
      root: "/repo",
      head: null,
      branch: null,
      shallow: false,
      refs: [],
      remotes: [],
      truncated: false,
    }),
  "git.history.log": () => Effect.succeed({ commits: [], nextOffset: null }),
  "git.history.detail": () => Effect.die("not called"),
  "git.history.diff": () => Effect.succeed({ patch: "", truncated: false }),
  "git.history.fetch": () => Effect.succeed([]),
});

it.effect("allows file readers to browse history but requires source-control write for fetch", () =>
  Effect.gen(function* () {
    const reader = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([AuthFilesystemReadScope]))),
    );
    expect((yield* reader[GIT_HISTORY_METHODS.repository]({ cwd: "/repo" })).root).toBe("/repo");
    expect(
      yield* reader[GIT_HISTORY_METHODS.fetch]({ cwd: "/repo" }).pipe(Effect.flip),
    ).toMatchObject({ requiredPermission: AuthSourceControlWriteScope });
    const writer = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([AuthSourceControlWriteScope]))),
    );
    expect(yield* writer[GIT_HISTORY_METHODS.fetch]({ cwd: "/repo" })).toEqual([]);
    expect(
      yield* writer[GIT_HISTORY_METHODS.repository]({ cwd: "/repo" }).pipe(Effect.flip),
    ).toMatchObject({ requiredPermission: AuthFilesystemReadScope });
  }),
);
