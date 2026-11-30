// @effect-diagnostics-next-line nodeBuiltinImport:off -- The cache is verified against native file rewrites and deletion.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Fixtures use the native path passed into the file cache.
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { UsageFileCache } from "./UsageFileCache.ts";
import type { UsageRecord } from "./usageRecord.ts";

const record: UsageRecord = {
  provider: "claude",
  sessionId: "s",
  model: "model",
  timestampMs: 0,
  speed: "standard",
  dedupeKey: "id",
  totals: {
    uncachedInputTokens: 1,
    cachedInputTokens: 0,
    cacheCreationTokens: 0,
    outputTokens: 2,
    reasoningTokens: 0,
  },
};

async function fixture() {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "usage-cache-"));
  const path = NodePath.join(root, "session.jsonl");
  await NodeFSP.writeFile(path, "first");
  return { path, [Symbol.asyncDispose]: () => NodeFSP.rm(root, { recursive: true, force: true }) };
}

it("reuses unchanged parsed history and invalidates rewritten or deleted files", async () => {
  await using file = await fixture();
  const cache = new UsageFileCache();
  const signal = new AbortController().signal;
  let reads = 0;
  async function* read() {
    reads++;
    yield {
      records: [{ ...record, model: await NodeFSP.readFile(file.path, "utf8") }],
      malformed: 0,
    };
  }
  await Array.fromAsync(cache.read(file.path, "claude", signal, read));
  const cached = await Array.fromAsync(cache.read(file.path, "claude", signal, read));
  expect(reads).toBe(1);
  expect(cached.flatMap((event) => event.records)[0]?.model).toBe("first");
  await NodeFSP.writeFile(file.path, "rewritten");
  const updated = await Array.fromAsync(cache.read(file.path, "claude", signal, read));
  expect(reads).toBe(2);
  expect(updated.flatMap((event) => event.records)[0]?.model).toBe("rewritten");
  await NodeFSP.unlink(file.path);
  await expect(
    Array.fromAsync(cache.read(file.path, "claude", signal, read)),
  ).rejects.toMatchObject({ code: "ENOENT" });
});

it("does not cache an interrupted or concurrently changed read", async () => {
  await using file = await fixture();
  const cache = new UsageFileCache();
  const signal = new AbortController().signal;
  let reads = 0;
  async function* read() {
    reads++;
    yield { records: [record], malformed: 0 };
    await NodeFSP.writeFile(file.path, String(reads));
  }
  const first = cache.read(file.path, "claude", signal, read);
  await first.next();
  await first.return(undefined);
  const changed = await Array.fromAsync(cache.read(file.path, "claude", signal, read));
  expect(reads).toBe(2);
  expect(changed.at(-1)?.incomplete).toBe(true);
  await Array.fromAsync(cache.read(file.path, "claude", signal, read));
  expect(reads).toBe(3);
});
