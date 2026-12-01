import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE quick_reply_devices (
    key_hash TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, library TEXT NOT NULL, issuer TEXT NOT NULL,
    code_hash TEXT UNIQUE, expires INTEGER, target TEXT REFERENCES quick_reply_devices(id) ON DELETE SET NULL
  )`;
  yield* sql`CREATE INDEX quick_reply_members ON quick_reply_devices(library)`;
  yield* sql`CREATE INDEX quick_reply_issuer ON quick_reply_devices(issuer)`;
  yield* sql`CREATE TABLE quick_replies (
    id TEXT PRIMARY KEY, library TEXT NOT NULL, text TEXT NOT NULL,
    revision TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE(library, text)
  )`;
});
