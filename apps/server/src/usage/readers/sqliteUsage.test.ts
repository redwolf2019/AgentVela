import { UsageFileCache } from "../UsageFileCache.ts";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Fixtures verify that native readonly scans leave database bytes unchanged.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Fixtures exercise native SQLite file names.
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { expect, it } from "@effect/vitest";
import { scanLocalUsage } from "../localUsageScan.ts";
import { parseAntigravityMetadata } from "./antigravityCodec.ts";

const range = { since: 0, until: Date.parse("2026-12-01T00:00:00Z") };
const context = () => ({
  environmentId: "host",
  cache: new UsageFileCache(),
  signal: new AbortController().signal,
  path: NodePath,
  now: () => range.until,
});
const data = (input = 10, output = 5) => ({
  role: "assistant",
  modelID: "gpt-5",
  time: { created: 1793534400000 },
  tokens: { input, output, reasoning: 2, cache: { read: 3, write: 4 } },
  content: "PRIVATE_TOOL_BODY",
});

async function fixture() {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "local-usage-sqlite-"));
  return { root, [Symbol.asyncDispose]: () => NodeFSP.rm(root, { recursive: true, force: true }) };
}

it("reads OpenCode without modifying the database or exposing message bodies", async () => {
  await using temp = await fixture();
  const file = NodePath.join(temp.root, "opencode.db");
  const db = new NodeSqlite.DatabaseSync(file);
  try {
    db.exec("CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT)");
    db.prepare("INSERT INTO message VALUES (?, ?, ?, ?)").run(
      "m1",
      "s1",
      1793534400000,
      JSON.stringify(data()),
    );
  } finally {
    db.close();
  }
  const before = await NodeFSP.readFile(file);
  const chunks = await Array.fromAsync(
    scanLocalUsage(
      [{ provider: "opencode", root: temp.root, instanceIds: ["oc"], kind: "opencode" }],
      range,
      context(),
    ),
  );
  const records = chunks.flatMap((chunk) => (chunk._tag === "records" ? chunk.records : []));
  expect(records).toHaveLength(1);
  expect(records[0]?.totals).toEqual({
    uncachedInputTokens: 10,
    cachedInputTokens: 3,
    cacheCreationTokens: 4,
    outputTokens: 7,
    reasoningTokens: 2,
  });
  expect(JSON.stringify(chunks)).not.toContain("PRIVATE_TOOL_BODY");
  expect(await NodeFSP.readFile(file)).toEqual(before);
});

it("links OpenCode fork copies by their native boundary and preserves the original message alias", async () => {
  await using temp = await fixture();
  const db = new NodeSqlite.DatabaseSync(NodePath.join(temp.root, "opencode.db"));
  try {
    db.exec(
      "CREATE TABLE session_v2 (id TEXT, fork_session_id TEXT, fork_boundary TEXT); CREATE TABLE session_message (id TEXT, session_id TEXT, seq INTEGER, type TEXT, time_created INTEGER, data TEXT)",
    );
    db.prepare("INSERT INTO session_v2 VALUES (?, ?, ?)").run(
      "child",
      "parent",
      JSON.stringify({ type: "through", messageID: "m1" }),
    );
    const insert = db.prepare("INSERT INTO session_message VALUES (?, ?, ?, 'assistant', ?, ?)");
    insert.run("m1", "parent", 1, 1793534400000, JSON.stringify(data()));
    insert.run("copy", "child", 1, 1793534400000, JSON.stringify(data()));
    insert.run("new", "child", 2, 1793534500000, JSON.stringify(data(20, 8)));
  } finally {
    db.close();
  }
  const chunks = await Array.fromAsync(
    scanLocalUsage(
      [{ provider: "opencode", root: temp.root, instanceIds: ["oc"], kind: "opencode" }],
      range,
      context(),
    ),
  );
  const records = chunks.flatMap((chunk) => (chunk._tag === "records" ? chunk.records : []));
  expect(records).toHaveLength(3);
  expect(records[0]?.id).toBe(records[1]?.id);
  expect(records[2]?.id).not.toBe(records[0]?.id);
  expect(records[0]?.aliases).toHaveLength(2);
});

function number(field: number, value: number): number[] {
  const varint = (n: number) => {
    const bytes: number[] = [];
    do {
      const byte = n % 128;
      n = Math.floor(n / 128);
      bytes.push(byte + (n ? 128 : 0));
    } while (n);
    return bytes;
  };
  return [...varint(field * 8), ...varint(value)];
}

function bytes(field: number, value: readonly number[]) {
  const encoded = number(field, value.length);
  encoded[0] = encoded[0]! + 2;
  return [...encoded, ...value];
}

const text = (field: number, value: string) => bytes(field, [...Buffer.from(value)]);
const usage = [
  ...number(1, 100),
  ...number(2, 10),
  ...number(3, 7),
  ...number(4, 4),
  ...number(5, 3),
  ...number(9, 2),
  ...text(11, "response"),
  ...text(12, "message"),
];
const generation = new Uint8Array(
  bytes(1, [
    ...number(3, 100),
    ...text(19, "claude-sonnet-4"),
    ...bytes(4, usage),
    ...bytes(9, bytes(4, number(1, 1793534400))),
  ]),
);

it("reads Antigravity native aliases and timestamps without a CLI or date guesses", async () => {
  await using temp = await fixture();
  const db = new NodeSqlite.DatabaseSync(NodePath.join(temp.root, "conversation.db"));
  try {
    db.exec("CREATE TABLE gen_metadata (idx INTEGER, data BLOB)");
    db.prepare("INSERT INTO gen_metadata VALUES (?, ?)").run(1, generation);
  } finally {
    db.close();
  }
  const chunks = await Array.fromAsync(
    scanLocalUsage(
      [{ provider: "antigravity", root: temp.root, instanceIds: ["ag"], kind: "antigravity" }],
      range,
      context(),
    ),
  );
  const records = chunks.flatMap((chunk) => (chunk._tag === "records" ? chunk.records : []));
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({
    timestampMs: 1793534400000,
    model: "claude-sonnet-4",
    totals: {
      uncachedInputTokens: 10,
      cachedInputTokens: 3,
      cacheCreationTokens: 4,
      outputTokens: 7,
      reasoningTokens: 2,
    },
  });
  expect(records[0]?.aliases).toHaveLength(2);
  const [undated] = parseAntigravityMetadata(
    new Uint8Array(bytes(9, [...number(2, 10)])),
    true,
    "session",
  );
  expect(undated).toMatchObject({ timestampMs: null, dedupeKey: null });
});

it.each([
  {
    names: [["gemini-4-neon"], ["claude-opus-4-6"]],
    expected: ["gemini-4-neon", "claude-opus-4-6"],
  },
  { names: [["gemini-4-neon", "gemini-4-hydrogen"]], expected: ["antigravity-model-1532"] },
  { names: [[]], expected: ["antigravity-model-1532"] },
  { names: [null], expected: ["antigravity-model-1532"] },
  { names: [["gemini-" + "x".repeat(256)]], expected: ["antigravity-model-1532"] },
])(
  "resolves unnamed Antigravity steps only from unambiguous database-local models: $names",
  async ({ names, expected }) => {
    await using temp = await fixture();
    for (const [index, models] of names.entries()) {
      const db = new NodeSqlite.DatabaseSync(NodePath.join(temp.root, `${index}.db`));
      try {
        db.exec("CREATE TABLE steps (metadata BLOB)");
        if (models !== null) {
          db.exec("CREATE TABLE gen_metadata (data BLOB)");
          for (const model of models)
            db.prepare("INSERT INTO gen_metadata VALUES (?)").run(
              new Uint8Array(bytes(1, [...number(3, 1532), ...text(19, model)])),
            );
        }
        db.prepare("INSERT INTO steps VALUES (?)").run(
          new Uint8Array([
            ...bytes(8, number(1, 1793534400)),
            ...bytes(9, [...number(1, 1532), ...number(2, 10), ...text(11, `step-${index}`)]),
          ]),
        );
      } finally {
        db.close();
      }
    }
    const chunks = await Array.fromAsync(
      scanLocalUsage(
        [{ provider: "antigravity", root: temp.root, instanceIds: ["ag"], kind: "antigravity" }],
        range,
        context(),
      ),
    );
    const records = chunks.flatMap((chunk) => (chunk._tag === "records" ? chunk.records : []));
    expect(records.map((record) => record.model).sort()).toEqual([...expected].sort());
    expect(records.map((record) => record.totals.uncachedInputTokens)).toEqual(
      expected.map(() => 10),
    );
  },
);

it("bounds Antigravity model lookups without dropping usage or forgetting conflicts", () => {
  const models = new Map(Array.from({ length: 1024 }, (_, id) => [id, "gemini-4-neon"]));
  for (const modelId of [1, 1532])
    parseAntigravityMetadata(
      new Uint8Array(bytes(1, [...number(3, modelId), ...text(19, "gemini-4-hydrogen")])),
      false,
      "session",
      models,
    );
  const [record] = parseAntigravityMetadata(
    new Uint8Array(bytes(9, [...number(1, 1532), ...number(2, 10)])),
    true,
    "session",
    models,
  );
  expect(record).toMatchObject({
    model: "antigravity-model-1532",
    totals: { uncachedInputTokens: 10 },
  });
  expect(models.size).toBe(1024);
  expect(models.get(1)).toBeNull();
});
