import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("122_WorkflowOpenedRunReceipts", (it) => {
  it.effect("adds an empty receipt table keyed by workflow and idempotency key", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 121 });
      const before = yield* sql<{ name: string }>`
        SELECT name FROM sqlite_master WHERE name = 'workflow_opened_run_receipts'
      `;
      assert.deepEqual(before, []);

      yield* runMigrations({ toMigrationInclusive: 122 });

      const count = yield* sql<{ n: number }>`
        SELECT COUNT(*) AS n FROM workflow_opened_run_receipts
      `;
      assert.equal(count[0]?.n, 0);
      yield* sql`INSERT INTO workflow_opened_run_receipts (workflow, idempotency_key) VALUES ('triage', 'issue:1')`;
      yield* sql`INSERT INTO workflow_opened_run_receipts (workflow, idempotency_key) VALUES ('triage', 'issue:2')`;
      yield* sql`INSERT INTO workflow_opened_run_receipts (workflow, idempotency_key) VALUES ('other', 'issue:1')`;
      const duplicate = yield* sql`
        INSERT INTO workflow_opened_run_receipts (workflow, idempotency_key) VALUES ('triage', 'issue:1')
      `.pipe(Effect.exit);
      assert.isTrue(duplicate._tag === "Failure");
    }),
  );
});
