import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("124_DropCommandReceiptSequenceIndex", (it) => {
  it.effect("drops the unused command receipt sequence index while keeping receipts intact", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 123 });
      yield* sql`INSERT INTO orchestration_command_receipts ${sql.insert({
        command_id: "cmd:124-test",
        aggregate_kind: "thread",
        aggregate_id: "thread:124-test",
        accepted_at: "2026-10-01T00:00:00.000Z",
        result_sequence: 1,
        status: "accepted",
        error: null,
      })}`;

      const beforeIndexes = yield* sql<{ readonly name: string }>`
        SELECT name FROM sqlite_master
        WHERE type = 'index' AND name = 'idx_orch_command_receipts_sequence'
      `;
      assert.deepEqual(beforeIndexes, [{ name: "idx_orch_command_receipts_sequence" }]);

      yield* runMigrations({ toMigrationInclusive: 124 });

      const afterIndexes = yield* sql<{ readonly name: string }>`
        SELECT name FROM sqlite_master
        WHERE type = 'index' AND name = 'idx_orch_command_receipts_sequence'
      `;
      assert.deepEqual(afterIndexes, []);

      const rows = yield* sql<{
        readonly command_id: string;
        readonly result_sequence: number;
        readonly status: string;
      }>`
        SELECT command_id, result_sequence, status FROM orchestration_command_receipts
      `;
      assert.deepEqual(rows, [
        { command_id: "cmd:124-test", result_sequence: 1, status: "accepted" },
      ]);
      assert.deepEqual(yield* runMigrations({ toMigrationInclusive: 124 }), []);
    }),
  );
});
