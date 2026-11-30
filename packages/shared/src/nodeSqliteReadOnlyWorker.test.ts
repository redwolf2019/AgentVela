import * as NodeSqlite from "node:sqlite";
import * as NodeWorkerThreads from "node:worker_threads";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import * as NodeSqliteClient from "./nodeSqliteClient.ts";

function observeQuery() {
  const workers = new Set<NodeWorkerThreads.Worker>();
  const started = Promise.withResolvers<void>();
  let delivered = false;
  const post = NodeWorkerThreads.Worker.prototype.postMessage;
  const spy = vi
    .spyOn(NodeWorkerThreads.Worker.prototype, "postMessage")
    .mockImplementation(function (this: NodeWorkerThreads.Worker, message: unknown) {
      workers.add(this);
      if (
        typeof message === "object" &&
        message !== null &&
        "sql" in message &&
        "id" in message &&
        typeof message.sql === "string" &&
        message.sql.startsWith("WITH RECURSIVE")
      ) {
        this.on("message", (reply: { id?: number }) => {
          if (reply.id === message.id) delivered = true;
        });
        queueMicrotask(() => started.resolve());
      }
      post.call(this, message);
    });
  return {
    workers,
    started: started.promise,
    delivered: () => delivered,
    [Symbol.dispose]: () => spy.mockRestore(),
  };
}

it.effect("cancels a read-only worker without delivering the abandoned query reply", () =>
  Effect.gen(function* () {
    using observed = observeQuery();
    const fs = yield* FileSystem.FileSystem;
    const path = yield* fs.makeTempFileScoped({ suffix: ".db" });
    const db = new NodeSqlite.DatabaseSync(path);
    db.exec("CREATE TABLE entries(value INTEGER); INSERT INTO entries VALUES(42)");
    db.close();
    const layer = NodeSqliteClient.layer({ filename: path, readonly: true, writerWorker: true });
    const read = Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      return yield* sql`SELECT value FROM entries`;
    });
    expect(yield* read.pipe(Effect.provide(layer))).toEqual([{ value: 42 }]);
    const query = yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      return yield* sql.unsafe(
        "WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x + 1 FROM n WHERE x < 1000000) SELECT sum(x) FROM n",
      );
    }).pipe(Effect.provide(layer), Effect.forkChild);
    yield* Effect.promise(() => observed.started);
    yield* Fiber.interrupt(query);
    expect((yield* Fiber.await(query))._tag).toBe("Failure");
    expect(observed.delivered()).toBe(false);
    expect(observed.workers.size).toBeGreaterThan(0);
    expect([...observed.workers].every((worker) => worker.threadId === -1)).toBe(true);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
