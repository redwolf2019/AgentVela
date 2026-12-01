import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { parseAntigravityMetadata } from "./antigravityCodec.ts";
import type { ParsedUsage } from "../transcriptFile.ts";

function metadataPages(
  sql: SqlClient.SqlClient,
  table: "gen_metadata" | "steps",
  sessionId: string,
  models: Map<number, string | null>,
) {
  const column = table === "steps" ? "metadata" : "data";
  return Stream.unfold(Number.MIN_SAFE_INTEGER, (after) =>
    sql
      .unsafe<{ row_id: number; data: unknown; size: number | null }>(
        `SELECT rowid AS row_id, octet_length(${column}) AS size, CASE WHEN octet_length(${column}) <= 67108864 THEN ${column} END AS data FROM ${table} WHERE rowid > ? ORDER BY rowid LIMIT 1`,
        [after],
      )
      .pipe(
        Effect.map((rows) => {
          const row = rows[0];
          if (row === undefined) return undefined;
          let parsed: ParsedUsage;
          try {
            parsed =
              row.data instanceof Uint8Array
                ? {
                    records: parseAntigravityMetadata(
                      row.data,
                      table === "steps",
                      sessionId,
                      models,
                    ),
                    malformed: 0,
                  }
                : { records: [], malformed: row.size === null && table === "steps" ? 0 : 1 };
          } catch {
            parsed = { records: [], malformed: 1 };
          }
          return [parsed, row.row_id] as const;
        }),
        Effect.withTracerEnabled(false),
      ),
  );
}

export function antigravityDatabase(path: string, sessionId: string) {
  return Stream.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const tables = new Set(
        (yield* sql.unsafe<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table'",
        )).map((row) => row.name),
      );
      if (!tables.has("gen_metadata") && !tables.has("steps"))
        return Stream.succeed({ records: [], malformed: 1 } satisfies ParsedUsage);
      const models = new Map<number, string | null>();
      return Stream.fromIterable(
        (["gen_metadata", "steps"] as const).filter((table) => tables.has(table)),
      ).pipe(Stream.flatMap((table) => metadataPages(sql, table, sessionId, models)));
    }),
  ).pipe(
    Stream.provide(NodeSqliteClient.layer({ filename: path, readonly: true, writerWorker: true })),
  );
}
