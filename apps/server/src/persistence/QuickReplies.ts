import { computeDpopAccessTokenHash as hash } from "@t3tools/shared/dpop";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Hex from "effect/encoding/Hex";
import {
  QUICK_REPLY_LIMIT,
  QuickReplyError,
  type QuickReplyAction,
  type QuickReplyList,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

type Sql = SqlClient.SqlClient;
type Device = { readonly id: string; readonly library: string };
type Reply = QuickReplyList["replies"][number];
const uuid = SecureRandom.SecureRandom.use((random) => random.uuidV4());
const pairCode = SecureRandom.SecureRandom.use((random) => random.randomBytes(8)).pipe(
  Effect.map((bytes) => Hex.encode(bytes).toUpperCase()),
);
const fail = (reason: QuickReplyError["reason"]) => new QuickReplyError({ reason });
const PairLifetime = 5 * 60 * 1000;

function deviceFor(sql: Sql, key: string) {
  return sql<Device>`SELECT id, library FROM quick_reply_devices WHERE key_hash = ${hash(key)}`;
}

const read = Effect.fn("QuickReplies.list")(function* (sql: Sql, key: string) {
  const [device] = yield* deviceFor(sql, key);
  if (!device) return { replies: [], devices: [] };
  const replies = yield* sql<Reply>`SELECT id, text, revision FROM quick_replies
    WHERE library = ${device.library} ORDER BY created DESC, rowid DESC`;
  const devices = yield* sql<{ id: string }>`SELECT id FROM quick_reply_devices
    WHERE library = ${device.library} ORDER BY rowid`;
  return { replies, devices: devices.map(({ id }) => ({ id, current: id === device.id })) };
});

function members(sql: Sql, library: string) {
  return sql<{
    n: number;
  }>`SELECT COUNT(*) AS n FROM quick_reply_devices WHERE library = ${library}`.pipe(
    Effect.map((rows) => rows[0]!.n),
  );
}

const writeReply = Effect.fn("QuickReplies.write")(function* (
  sql: Sql,
  library: string,
  action: Extract<QuickReplyAction, { _tag: "add" | "edit" | "delete" }>,
  now: number,
) {
  if (action._tag !== "add") {
    const rows = yield* sql`SELECT 1 FROM quick_replies WHERE library = ${library}
      AND id = ${action.id} AND revision = ${action.revision}`;
    if (!rows.length) return yield* fail("changed");
  }
  if (action._tag === "delete") {
    yield* sql`DELETE FROM quick_replies WHERE library = ${library} AND id = ${action.id}`;
    return;
  }
  const [existing] = yield* sql<{
    id: string;
  }>`SELECT id FROM quick_replies WHERE library = ${library} AND text = ${action.text}`;
  if (existing && (action._tag === "add" || existing.id !== action.id))
    return yield* fail("duplicate");
  if (action._tag === "edit") {
    yield* sql`UPDATE quick_replies SET text = ${action.text}, revision = ${yield* uuid} WHERE library = ${library} AND id = ${action.id}`;
    return;
  }
  const [count] = yield* sql<{
    n: number;
  }>`SELECT COUNT(*) AS n FROM quick_replies WHERE library = ${library}`;
  if (count!.n >= QUICK_REPLY_LIMIT) return yield* fail("limit");
  yield* sql`INSERT INTO quick_replies (id, library, text, revision, created)
    VALUES (${yield* uuid}, ${library}, ${action.text}, ${yield* uuid}, ${now})`;
});

const confirm = Effect.fn("QuickReplies.confirm")(function* (
  sql: Sql,
  owner: Device,
  code: string,
  now: number,
) {
  const [source] = yield* sql<Device>`SELECT id, library FROM quick_reply_devices
    WHERE code_hash = ${hash(code)} AND expires > ${now} AND target = ${owner.id}`;
  if (!source || source.library === owner.library) return yield* fail("code");
  if ((yield* members(sql, source.library)) !== 1) return yield* fail("shared");
  if ((yield* members(sql, owner.library)) >= 16) return yield* fail("limit");
  const [merged] = yield* sql<{ n: number }>`SELECT COUNT(DISTINCT text) AS n FROM quick_replies
    WHERE library IN (${source.library}, ${owner.library})`;
  if (merged!.n > QUICK_REPLY_LIMIT) return yield* fail("limit");
  yield* sql`DELETE FROM quick_replies WHERE library = ${source.library} AND text IN
    (SELECT text FROM quick_replies WHERE library = ${owner.library})`;
  yield* sql`UPDATE quick_replies SET library = ${owner.library} WHERE library = ${source.library}`;
  yield* sql`UPDATE quick_reply_devices SET library = ${owner.library}, code_hash = NULL, expires = NULL, target = NULL
    WHERE id = ${source.id}`;
  yield* sql`UPDATE quick_reply_devices SET code_hash = NULL, expires = NULL, target = NULL WHERE target = ${source.id}`;
});

const deviceForChange = Effect.fn("QuickReplies.deviceForChange")(function* (
  sql: Sql,
  key: string,
  issuer: string,
) {
  const [existing] = yield* deviceFor(sql, key);
  if (existing) return existing;
  const [count] = yield* sql<{
    n: number;
  }>`SELECT COUNT(*) AS n FROM quick_reply_devices WHERE issuer = ${issuer}`;
  if (count!.n >= 16) return yield* fail("limit");
  const device = { id: yield* uuid, library: yield* uuid };
  yield* sql`INSERT INTO quick_reply_devices (key_hash,id,library,issuer) VALUES (${hash(key)},${device.id},${device.library},${issuer})`;
  return device;
});
const change = Effect.fn("QuickReplies.change")(function* (
  sql: Sql,
  key: string,
  issuer: string,
  action: QuickReplyAction,
) {
  const now = yield* Clock.currentTimeMillis;
  const self = yield* deviceForChange(sql, key, issuer);
  switch (action._tag) {
    case "add":
    case "edit":
    case "delete":
      yield* writeReply(sql, self.library, action, now);
      break;
    case "invite":
    case "request": {
      let target: string | null = null;
      if (action._tag === "request") {
        if ((yield* members(sql, self.library)) !== 1) return yield* fail("shared");
        const [owner] = yield* sql<Device>`SELECT id, library FROM quick_reply_devices WHERE
          code_hash = ${hash(action.code)} AND expires > ${now} AND target IS NULL`;
        if (!owner || owner.library === self.library) return yield* fail("code");
        target = owner.id;
        yield* sql`UPDATE quick_reply_devices SET code_hash = NULL, expires = NULL WHERE id = ${target}`;
      }
      const code = yield* pairCode;
      yield* sql`UPDATE quick_reply_devices SET code_hash = ${hash(code)}, expires = ${now + PairLifetime},
        target = ${target} WHERE id = ${self.id}`;
      return { code };
    }
    case "confirm":
      yield* confirm(sql, self, action.code, now);
      break;
    case "remove": {
      if (self.id === action.id) return yield* fail("changed");
      yield* sql`UPDATE quick_reply_devices SET code_hash = NULL, expires = NULL, target = NULL WHERE target = ${action.id}`;
      const removed =
        yield* sql`DELETE FROM quick_reply_devices WHERE id = ${action.id} AND library = ${self.library} RETURNING id`;
      if (!removed.length) return yield* fail("changed");
      break;
    }
  }
  return { code: null };
});

export function quickReplyHandlers(
  sql: Sql,
  sessionId: string,
  random: SecureRandom.SecureRandom["Service"],
) {
  const storageError = () => fail("storage");
  return {
    "quickReplies.list": ({ deviceKey }: { deviceKey: string }) =>
      sql
        .withTransaction(read(sql, deviceKey))
        .pipe(NodeSqliteClient.readOnly, Effect.mapError(storageError)),
    "quickReplies.change": ({
      deviceKey,
      action,
    }: {
      deviceKey: string;
      action: QuickReplyAction;
    }) =>
      sql
        .withTransaction(change(sql, deviceKey, sessionId, action))
        .pipe(
          Effect.provideService(SecureRandom.SecureRandom, random),
          Effect.catchTags({ SqlError: () => Effect.fail(storageError()) }),
        ),
  };
}
