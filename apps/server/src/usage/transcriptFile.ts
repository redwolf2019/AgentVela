// @effect-diagnostics-next-line nodeBuiltinImport:off -- Chunked projection avoids retaining complete transcript lines.
import * as NodeFS from "node:fs";
import * as NodeStringDecoder from "node:string_decoder";
import * as NodeZlib from "node:zlib";
import { createTranscriptJsonReader } from "../project/AgentSessionJson.ts";
import type { SelectedFields, TranscriptUsageFormat, UsageRecord } from "./usageRecord.ts";
import { claudeUsageFormat } from "./readers/claudeUsage.ts";
import { codexUsageFormat } from "./readers/codexUsage.ts";
import { initialCodexScanState } from "./readers/codexState.ts";
import { grokUsageFormat } from "./readers/grokUsage.ts";
import { piUsageFormat } from "./readers/piUsage.ts";

export interface ParsedUsage {
  readonly records: readonly UsageRecord[];
  readonly malformed: number;
  readonly incomplete?: boolean;
}

export async function readUsageJsonFile(
  path: string,
  fields: SelectedFields,
  signal: AbortSignal,
): Promise<unknown> {
  let bytes = 0;
  const reader = createTranscriptJsonReader((size) => {
    bytes += size;
    if (bytes > 512 * 1024) throw new Error("Usage metadata exceeds its limit");
  }, selectFields(fields));
  const decoder = new NodeStringDecoder.StringDecoder("utf8");
  const stream = NodeFS.createReadStream(path, { highWaterMark: 64 * 1024, signal });
  try {
    for await (const buffer of stream) reader.write(decoder.write(buffer));
    reader.write(decoder.end());
    return reader.finish();
  } finally {
    stream.destroy();
  }
}

function selectFields(fields: SelectedFields) {
  return (path: ReadonlyArray<string | number | null>) => {
    let selected: true | SelectedFields = fields;
    for (const key of path) {
      if (selected === true) return true;
      if (typeof key !== "string" || !Object.hasOwn(selected, key)) return false;
      selected = selected[key]!;
    }
    return true;
  };
}

function makeParser<State>(format: TranscriptUsageFormat<State>, state: State) {
  let malformed = 0;
  return {
    select: selectFields(format.selectFields),
    consume(value: unknown): ParsedUsage {
      const records = format.parseProjected(value, state);
      const count = format.readMalformedRecords?.(state).length ?? 0;
      const delta = count - malformed;
      malformed = count;
      return { records, malformed: delta };
    },
    finish: (): ParsedUsage => ({ records: format.finish?.(state) ?? [], malformed: 0 }),
  };
}

function parserFor(provider: string) {
  switch (provider) {
    case "codex":
      return makeParser(codexUsageFormat, initialCodexScanState());
    case "claude":
      return makeParser(claudeUsageFormat, undefined);
    case "grok":
      return makeParser(grokUsageFormat, undefined);
    case "pi":
      return makeParser(piUsageFormat, { sessionId: "" });
    default:
      throw new Error("Unsupported transcript format");
  }
}

function lineDecoder(parser: ReturnType<typeof parserFor>) {
  let bytes = 0;
  let hasText = false;
  let failed = false;
  let reader = createReader();
  function createReader() {
    return createTranscriptJsonReader((size) => {
      bytes += size;
      if (bytes > 512 * 1024) throw new Error("Usage metadata exceeds its limit");
    }, parser.select);
  }
  return {
    write(value: string) {
      hasText ||= value.trim().length > 0;
      if (failed) return;
      try {
        reader.write(value);
      } catch {
        failed = true;
      }
    },
    finish(): ParsedUsage {
      try {
        if (!hasText) return { records: [], malformed: 0 };
        const projected = failed ? undefined : reader.finish();
        return projected === undefined ? { records: [], malformed: 1 } : parser.consume(projected);
      } catch {
        return { records: [], malformed: 1 };
      } finally {
        bytes = 0;
        hasText = false;
        failed = false;
        reader = createReader();
      }
    },
  };
}

export async function* readTranscriptFile(
  path: string,
  provider: string,
  signal: AbortSignal,
): AsyncGenerator<ParsedUsage> {
  const parser = parserFor(provider);
  const decoder = new NodeStringDecoder.StringDecoder("utf8");
  const line = lineDecoder(parser);
  const source = NodeFS.createReadStream(path, { highWaterMark: 64 * 1024, signal });
  const stream = path.endsWith(".zst")
    ? source.compose(NodeZlib.createZstdDecompress(), { signal })
    : source;
  try {
    for await (const buffer of stream) {
      const text = decoder.write(buffer);
      let offset = 0;
      let end = text.indexOf("\n");
      while (end !== -1) {
        line.write(text.slice(offset, end));
        yield line.finish();
        offset = end + 1;
        end = text.indexOf("\n", offset);
      }
      line.write(text.slice(offset));
    }
    line.write(decoder.end());
    yield line.finish();
    yield parser.finish();
  } finally {
    stream.destroy();
    source.destroy();
  }
}
