import { UsageFileCache } from "./UsageFileCache.ts";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Native directory iterators keep filesystem traversal bounded.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodeZlib from "node:zlib";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Fixtures use the same native paths as Node streams.
import * as NodePath from "node:path";
import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import { scanLocalUsage } from "./localUsageScan.ts";
import { readTranscriptFile } from "./transcriptFile.ts";
import type { LocalUsageSourcePlan } from "./localUsageSources.ts";

it("keeps every instance when two configured paths resolve to the same directory", async () => {
  await using temp = await fixture();
  const actual = NodePath.join(temp.root, "actual");
  const alias = NodePath.join(temp.root, "alias");
  await NodeFSP.mkdir(actual);
  await NodeFSP.symlink(actual, alias, "dir");
  const plans = [
    { ...source(actual), instanceIds: ["one"] },
    { ...source(alias), instanceIds: ["two"] },
  ];
  const chunks = await Array.fromAsync(
    scanLocalUsage(plans, range, {
      environmentId: "host",
      cache: new UsageFileCache(),
      path: NodePath,
      now: () => range.until,
      signal: new AbortController().signal,
    }),
  );
  expect(
    chunks.filter((chunk) => chunk._tag === "source").map((chunk) => chunk.source.instanceIds),
  ).toEqual([["one", "two"]]);
});

async function fixture() {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "agentvela-usage-"));
  return { root, [Symbol.asyncDispose]: () => NodeFSP.rm(root, { recursive: true, force: true }) };
}

const line = (id: string, body = "") =>
  JSON.stringify({
    type: "assistant",
    timestamp: "2026-11-01T12:00:00Z",
    requestId: id,
    message: {
      id,
      model: "claude-sonnet-4",
      content: body,
      usage: { input_tokens: 10, output_tokens: 20 },
    },
  });
const range = { since: 0, until: Date.parse("2026-12-01T00:00:00Z") };

it("reads compressed local history with the same identities as plain transcripts", async () => {
  await using temp = await fixture();
  await NodeFSP.writeFile(
    NodePath.join(temp.root, "session.jsonl.zst"),
    NodeZlib.zstdCompressSync(line("one")),
  );
  const rows = await Array.fromAsync(
    scanLocalUsage([source(temp.root)], range, {
      environmentId: "host",
      cache: new UsageFileCache(),
      path: NodePath,
      now: () => range.until,
      signal: new AbortController().signal,
    }),
  );
  expect(rows.flatMap((row) => (row._tag === "records" ? row.records : []))).toMatchObject([
    { totals: { uncachedInputTokens: 10, outputTokens: 20 } },
  ]);
});
const source = (root: string): LocalUsageSourcePlan => ({
  provider: "claude",
  root,
  instanceIds: ["claude"],
  kind: "transcript",
});

it("streams bounded usage without network calls or message text and removes deleted history", async () => {
  await using temp = await fixture();
  using network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Network forbidden"));
  const file = NodePath.join(temp.root, "session.jsonl");
  await NodeFSP.writeFile(
    file,
    Array.from({ length: 260 }, (_, index) => line(String(index), "PRIVATE_MESSAGE")).join("\n"),
  );
  const chunks = await Array.fromAsync(
    scanLocalUsage([source(temp.root)], range, {
      environmentId: "host",
      cache: new UsageFileCache(),
      path: NodePath,
      now: () => range.until,
      signal: new AbortController().signal,
    }),
  );
  const records = chunks.flatMap((chunk) => (chunk._tag === "records" ? chunk.records : []));
  expect(records).toHaveLength(260);
  expect(
    chunks.filter((chunk) => chunk._tag === "records").map((chunk) => chunk.records.length),
  ).toEqual([128, 128, 4]);
  expect(JSON.stringify(chunks)).not.toContain("PRIVATE_MESSAGE");
  expect(network).not.toHaveBeenCalled();
  await NodeFSP.unlink(file);
  const next = await Array.fromAsync(
    scanLocalUsage([source(temp.root)], range, {
      environmentId: "host",
      cache: new UsageFileCache(),
      path: NodePath,
      now: () => range.until,
      signal: new AbortController().signal,
    }),
  );
  expect(next.some((chunk) => chunk._tag === "records")).toBe(false);
  expect(next[0]).toMatchObject({ _tag: "source", source: { status: "missing" } });
});

it("skips unselected huge text and reports malformed records instead of a complete zero", async () => {
  await using temp = await fixture();
  const file = NodePath.join(temp.root, "session.jsonl");
  await NodeFSP.writeFile(
    file,
    `${line("one", "中".repeat(700_000))}\n{invalid}\n${line("two")}\n`,
  );
  const chunks = await Array.fromAsync(
    scanLocalUsage([source(temp.root)], range, {
      environmentId: "host",
      cache: new UsageFileCache(),
      path: NodePath,
      now: () => range.until,
      signal: new AbortController().signal,
    }),
  );
  expect(chunks.flatMap((chunk) => (chunk._tag === "records" ? chunk.records : []))).toHaveLength(
    2,
  );
  expect(chunks.find((chunk) => chunk._tag === "source")).toMatchObject({
    source: { status: "partial", malformedRecords: 1 },
  });
});

it("keeps missing and unsupported sources distinct and honors cancellation", async () => {
  await using temp = await fixture();
  const plans: LocalUsageSourcePlan[] = [
    source(NodePath.join(temp.root, "missing")),
    { ...source(temp.root), provider: "cursor", root: null, kind: "unsupported" },
  ];
  const chunks = await Array.fromAsync(
    scanLocalUsage(plans, range, {
      environmentId: "host",
      cache: new UsageFileCache(),
      path: NodePath,
      now: () => range.until,
      signal: new AbortController().signal,
    }),
  );
  expect(
    chunks.filter((chunk) => chunk._tag === "source").map((chunk) => chunk.source.status),
  ).toEqual(["missing", "unsupported"]);
  const controller = new AbortController();
  controller.abort();
  await expect(
    Array.fromAsync(
      scanLocalUsage(plans, range, {
        environmentId: "host",
        cache: new UsageFileCache(),
        path: NodePath,
        now: () => range.until,
        signal: controller.signal,
      }),
    ),
  ).rejects.toThrow();
});

it("flushes incomplete Codex request ledgers at the file boundary", async () => {
  await using temp = await fixture();
  const file = NodePath.join(temp.root, "session.jsonl");
  await NodeFSP.writeFile(
    file,
    [
      JSON.stringify({ type: "turn_context", payload: { model: "gpt-5" } }),
      JSON.stringify({
        type: "token_usage_record",
        timestamp: "2026-11-01T12:00:00Z",
        payload: { usage: { input_tokens: 10, output_tokens: 2 } },
      }),
    ].join("\n"),
  );
  const records = (
    await Array.fromAsync(readTranscriptFile(file, "codex", new AbortController().signal))
  ).flatMap((entry) => entry.records);
  expect(records).toMatchObject([
    { dedupeKey: null, totals: { uncachedInputTokens: 10, outputTokens: 2 } },
  ]);
});

it("rejects invalid counters rather than turning corrupt usage into zero", async () => {
  await using temp = await fixture();
  const invalid = JSON.parse(line("bad"));
  invalid.message.usage.input_tokens = -10;
  await NodeFSP.writeFile(
    NodePath.join(temp.root, "session.jsonl"),
    `${JSON.stringify(invalid)}\n${line("good")}`,
  );
  const chunks = await Array.fromAsync(
    scanLocalUsage([source(temp.root)], range, {
      environmentId: "host",
      cache: new UsageFileCache(),
      path: NodePath,
      now: () => range.until,
      signal: new AbortController().signal,
    }),
  );
  expect(chunks.flatMap((chunk) => (chunk._tag === "records" ? chunk.records : []))).toHaveLength(
    1,
  );
  expect(chunks.find((chunk) => chunk._tag === "source")).toMatchObject({
    source: { status: "partial", malformedRecords: 1 },
  });
});
