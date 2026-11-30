// @effect-diagnostics-next-line nodeBuiltinImport:off -- File identity and nanosecond timestamps invalidate native transcript reads.
import * as NodeFSP from "node:fs/promises";
import type { ParsedUsage } from "./transcriptFile.ts";
import type { UsageRecord } from "./usageRecord.ts";

const CACHE_BYTES = 32 * 1024 * 1024;
const FILE_BYTES = 8 * 1024 * 1024;
interface Entry {
  fingerprint: string;
  rows: string[];
  malformed: number;
  bytes: number;
}

async function fingerprint(path: string) {
  const stat = await NodeFSP.stat(path, { bigint: true });
  let wal = "";
  if (path.endsWith(".db")) {
    try {
      const info = await NodeFSP.stat(`${path}-wal`, { bigint: true });
      wal = `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
    } catch (cause) {
      if (
        typeof cause !== "object" ||
        cause === null ||
        !("code" in cause) ||
        cause.code !== "ENOENT"
      )
        throw cause;
    }
  }
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}/${wal}`;
}

function append(entry: Entry, parsed: ParsedUsage) {
  entry.malformed += parsed.malformed;
  if (entry.bytes > FILE_BYTES) return;
  const rows = entry.rows;
  for (const record of parsed.records) {
    const encoded = JSON.stringify(record);
    entry.bytes += encoded.length * 2;
    if (entry.bytes > FILE_BYTES) {
      rows.length = 0;
      return;
    }
    rows.push(encoded);
  }
}

export class UsageFileCache {
  readonly #entries = new Map<string, Entry>();
  #bytes = 0;

  #remove(key: string) {
    this.#bytes -= this.#entries.get(key)?.bytes ?? 0;
    this.#entries.delete(key);
  }

  #store(key: string, entry: Entry) {
    this.#remove(key);
    while (
      this.#entries.size &&
      (this.#bytes + entry.bytes > CACHE_BYTES || this.#entries.size >= 2048)
    )
      this.#remove(this.#entries.keys().next().value!);
    this.#entries.set(key, entry);
    this.#bytes += entry.bytes;
  }

  async *read(
    path: string,
    provider: string,
    signal: AbortSignal,
    read: () => AsyncIterable<ParsedUsage>,
  ): AsyncGenerator<ParsedUsage> {
    signal.throwIfAborted();
    const key = `${provider}:${path}`;
    let version: string;
    try {
      version = await fingerprint(path);
    } catch (cause) {
      this.#remove(key);
      throw cause;
    }
    const cached = this.#entries.get(key);
    if (cached?.fingerprint === version) {
      this.#store(key, cached);
      for (let offset = 0; offset < cached.rows.length; offset += 128) {
        signal.throwIfAborted();
        yield {
          records: cached.rows
            .slice(offset, offset + 128)
            .map((row) => JSON.parse(row) as UsageRecord),
          malformed: 0,
        };
      }
      yield { records: [], malformed: cached.malformed };
      return;
    }
    this.#remove(key);
    const entry: Entry = {
      fingerprint: version,
      rows: [],
      malformed: 0,
      bytes: 512 + key.length * 2,
    };
    for await (const parsed of read()) {
      append(entry, parsed);
      yield parsed;
    }
    signal.throwIfAborted();
    const unchanged = (await fingerprint(path)) === version;
    if (!unchanged) yield { records: [], malformed: 0, incomplete: true };
    else if (entry.bytes <= FILE_BYTES) this.#store(key, entry);
  }
}
