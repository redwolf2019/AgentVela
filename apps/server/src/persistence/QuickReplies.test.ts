import { assert, it } from "@effect/vitest";
import {
  AuthOrchestrationReadScope,
  AuthOrchestrationOperateScope,
  RpcScopeAuthorization,
  QuickRepliesRpcGroup,
  QUICK_REPLY_LIMIT,
  type QuickReplyAction,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as RpcTest from "effect/rpc/RpcTest";
import * as RpcAuthorization from "../auth/RpcAuthorization.ts";
import { TestClock } from "effect/testing";
import migration from "./Migrations/121_QuickReplies.ts";
import { quickReplyHandlers } from "./QuickReplies.ts";

const setup = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const api = quickReplyHandlers(yield* SqlClient.SqlClient, yield* random.uuidV4(), random);
  const client = (deviceKey: string) => ({
    list: () => api["quickReplies.list"]({ deviceKey }),
    change: (action: QuickReplyAction) => api["quickReplies.change"]({ deviceKey, action }),
  });
  return {
    desktop: client(yield* random.uuidV4()),
    phone: client(yield* random.uuidV4()),
    outsider: client(yield* random.uuidV4()),
  };
});
const layer = it.layer(
  Layer.effectDiscard(migration).pipe(
    Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
    Layer.merge(SecureRandom.layerWebCrypto),
  ),
);
layer("Private quick replies", (it) => {
  it.effect("requires both devices, merges once, and invalidates removed devices immediately", () =>
    Effect.gen(function* () {
      const { desktop, phone, outsider } = yield* setup;
      for (const client of [desktop, phone])
        yield* client.change({ _tag: "add", text: "Continue" });
      yield* phone.change({ _tag: "add", text: "Test\nfirst" });
      const invite = (yield* desktop.change({ _tag: "invite" })).code!;
      const approval = (yield* phone.change({ _tag: "request", code: invite })).code!;
      assert.equal((yield* desktop.list()).replies.length, 1);
      assert.equal(
        (yield* outsider.change({ _tag: "confirm", code: approval }).pipe(Effect.flip)).reason,
        "code",
      );
      yield* desktop.change({ _tag: "confirm", code: approval });
      assert.equal(
        (yield* desktop.change({ _tag: "confirm", code: approval }).pipe(Effect.flip)).reason,
        "code",
      );
      const list = yield* desktop.list();
      assert.deepStrictEqual((yield* phone.list()).replies, list.replies);
      assert.equal(list.replies.length, 2);
      const outsiderCode = (yield* outsider.change({ _tag: "invite" })).code!;
      assert.equal(
        (yield* phone.change({ _tag: "request", code: outsiderCode }).pipe(Effect.flip)).reason,
        "shared",
      );
      const invitedByPhone = (yield* phone.change({ _tag: "invite" })).code!;
      const pending = (yield* outsider.change({ _tag: "request", code: invitedByPhone })).code!;
      yield* desktop.change({ _tag: "remove", id: list.devices.find((d) => !d.current)!.id });
      assert.equal(
        (yield* phone.change({ _tag: "request", code: pending }).pipe(Effect.flip)).reason,
        "code",
      );
      assert.deepStrictEqual((yield* phone.list()).replies, []);
      assert.equal(
        (yield* phone.change({ _tag: "delete", ...list.replies[0]! }).pipe(Effect.flip)).reason,
        "changed",
      );
      assert.deepStrictEqual((yield* desktop.list()).replies, list.replies);
    }),
  );
});

layer("Quick reply authorization", (it) => {
  it.effect("checks read-only scope before looking up a library or issuing an invite", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const group = QuickRepliesRpcGroup.middleware(RpcScopeAuthorization);
      const random = yield* SecureRandom.SecureRandom;
      const handlers = group.toLayer(quickReplyHandlers(sql, "read-only", random));
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([AuthOrchestrationReadScope]))),
      );
      const deviceKey = yield* random.uuidV4();
      assert.deepStrictEqual(yield* client["quickReplies.list"]({ deviceKey }), {
        devices: [],
        replies: [],
      });
      const denied = yield* client["quickReplies.change"]({
        deviceKey,
        action: { _tag: "invite" },
      }).pipe(Effect.flip);
      assert.deepInclude(denied, { requiredPermission: AuthOrchestrationOperateScope });
    }),
  );
});

layer("Quick reply merge limits", (it) => {
  it.effect(
    "rolls back an over-limit merge, then accepts the same confirmation after freeing space",
    () =>
      Effect.gen(function* () {
        const { desktop, phone } = yield* setup;
        for (let i = 0; i < QUICK_REPLY_LIMIT; i++)
          yield* desktop.change({ _tag: "add", text: String(i) });
        yield* phone.change({ _tag: "add", text: "Phone only" });
        const invite = (yield* desktop.change({ _tag: "invite" })).code!;
        const approval = (yield* phone.change({ _tag: "request", code: invite })).code!;
        assert.equal(
          (yield* desktop.change({ _tag: "confirm", code: approval }).pipe(Effect.flip)).reason,
          "limit",
        );
        assert.equal((yield* phone.list()).replies[0]!.text, "Phone only");
        const newest = (yield* desktop.list()).replies[0]!;
        yield* desktop.change({ _tag: "delete", id: newest.id, revision: newest.revision });
        yield* desktop.change({ _tag: "confirm", code: approval });
        assert.equal((yield* phone.list()).replies.length, QUICK_REPLY_LIMIT);
      }),
  );
});

layer("Quick reply editing", (it) => {
  it.effect("preserves whitespace, detects duplicates and stale edits, and expires invites", () =>
    Effect.gen(function* () {
      const { desktop, phone } = yield* setup;
      const text = " Please\ncontinue ";
      yield* desktop.change({ _tag: "add", text });
      assert.equal(
        (yield* desktop.change({ _tag: "add", text }).pipe(Effect.flip)).reason,
        "duplicate",
      );
      const [first] = (yield* desktop.list()).replies;
      assert.equal(first!.text, text);
      yield* desktop.change({ ...first!, _tag: "edit", text: "Done" });
      assert.equal(
        (yield* desktop.change({ ...first!, _tag: "delete" }).pipe(Effect.flip)).reason,
        "changed",
      );
      const invite = (yield* desktop.change({ _tag: "invite" })).code!;
      yield* TestClock.adjust("6 minutes");
      assert.equal(
        (yield* phone.change({ _tag: "request", code: invite }).pipe(Effect.flip)).reason,
        "code",
      );
    }),
  );
});
