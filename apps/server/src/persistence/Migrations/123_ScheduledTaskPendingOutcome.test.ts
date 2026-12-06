import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("123_ScheduledTaskPendingOutcome", (it) => {
  it.effect("keeps existing scheduled tasks and leaves their pending outcome empty", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 122 });
      yield* sql`INSERT INTO scheduled_tasks ${sql.insert({
        task_id: "existing",
        title: "task",
        prompt: "Run",
        enabled: 1,
        schedule_json: '{"type":"interval","everyMs":60000}',
        project_id: "project",
        thread_id: null,
        workspace_strategy_json: '{"type":"root"}',
        model_selection_json: '{"instanceId":"codex","model":"gpt-5"}',
        runtime_mode: "full-access",
        interaction_mode: "default",
        created_by: "user",
        creation_source: "web",
        created_at: "2026-10-01T00:00:00.000Z",
        updated_at: "2026-10-01T00:00:00.000Z",
        next_run_at: null,
        last_run_at: "2026-10-01T00:00:00.000Z",
        last_run_status: "succeeded",
        last_run_error: null,
        run_count: 1,
      })}`;

      yield* runMigrations({ toMigrationInclusive: 123 });

      const rows = yield* sql<{
        task_id: string;
        last_run_status: string;
        pending_outcome_thread_id: string | null;
        pending_outcome_message_id: string | null;
      }>`SELECT task_id, last_run_status, pending_outcome_thread_id, pending_outcome_message_id FROM scheduled_tasks`;
      assert.deepEqual(rows, [
        {
          task_id: "existing",
          last_run_status: "succeeded",
          pending_outcome_thread_id: null,
          pending_outcome_message_id: null,
        },
      ]);
    }),
  );
});
