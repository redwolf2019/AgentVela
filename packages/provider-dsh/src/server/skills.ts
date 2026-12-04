/**
 * Passively scans DeepSeek Harness skill roots (`dsh-skill-filesystem`) for the
 * composer `$` picker without starting a `dsh` process.
 *
 * @module provider-dsh/server/skills
 */
import type { ServerProviderSkill } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";

const MAX_SKILL_BYTES = 64 * 1024;
const VALID_SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function parseFrontmatterScalar(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    const inner = trimmed.slice(1, -1).trim();
    return inner.length > 0 ? inner : undefined;
  }
  return trimmed;
}

const BLOCK_SCALAR_MARKERS = new Set([">", ">-", "|", "|-"]);

export function parseDshSkillFrontmatter(
  content: string,
): { readonly name: string; readonly description: string } | undefined {
  const lines = content.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return undefined;
  let name: string | undefined;
  let description: string | undefined;
  let closed = false;

  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.trim() === "---") {
      closed = true;
      break;
    }
    const separator = line.indexOf(":");
    if (separator <= 0 || line.startsWith(" ") || line.startsWith("\t")) continue;
    const key = line.slice(0, separator).trim();
    const rawValue = line.slice(separator + 1).trim();
    if (key === "description" && BLOCK_SCALAR_MARKERS.has(rawValue)) {
      const blockLines: Array<string> = [];
      while (index + 1 < lines.length && /^[ \t]+/.test(lines[index + 1] ?? "")) {
        index += 1;
        blockLines.push((lines[index] ?? "").trim());
      }
      const joined = blockLines.filter((part) => part.length > 0).join(" ");
      if (joined.length > 0) description = joined;
      continue;
    }
    const value = parseFrontmatterScalar(rawValue);
    if (key === "name" && value !== undefined) name = value;
    if (key === "description" && value !== undefined) description = value;
  }
  if (!closed || !name || !description || !VALID_SKILL_NAME.test(name)) return undefined;
  return { name, description };
}

const readBoundedUtf8 = Effect.fn("DshSkills.readBoundedUtf8")(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem;
  const info = yield* fs.stat(filePath).pipe(Effect.orElseSucceed(() => null));
  if (info === null || info.type !== "File") return undefined;
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  yield* fs.stream(filePath, { bytesToRead: MAX_SKILL_BYTES, chunkSize: 16 * 1024 }).pipe(
    Stream.runForEach((chunk) =>
      Effect.sync(() => {
        chunks.push(chunk);
        total += chunk.length;
      }),
    ),
    Effect.ignore,
  );
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
});

const scanSkillRoot = Effect.fn("DshSkills.scanSkillRoot")(function* (
  rootDir: string,
  scope: "project" | "user",
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries = yield* fs
    .readDirectory(rootDir)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const found: Array<ServerProviderSkill> = [];

  for (const entry of [...entries].toSorted()) {
    if (entry.startsWith(".")) continue;
    const entryPath = path.join(rootDir, entry);
    const stat = yield* fs.stat(entryPath).pipe(Effect.orElseSucceed(() => null));
    if (stat === null) continue;
    const skillPath =
      stat.type === "Directory"
        ? path.join(entryPath, "SKILL.md")
        : stat.type === "File" && entry.endsWith(".md")
          ? entryPath
          : undefined;
    if (skillPath === undefined) continue;
    const content = yield* readBoundedUtf8(skillPath);
    if (content === undefined) continue;
    const parsed = parseDshSkillFrontmatter(content);
    if (parsed === undefined) continue;
    found.push({
      name: parsed.name,
      description: parsed.description,
      path: skillPath,
      scope,
      enabled: true,
    });
  }
  return found;
});

export const discoverDshSkills = Effect.fn("DshSkills.discover")(function* (input: {
  readonly cwd: string;
  readonly dshHome: string;
  readonly environment: NodeJS.ProcessEnv;
}): Effect.fn.Return<ReadonlyArray<ServerProviderSkill>, never, FileSystem.FileSystem | Path.Path> {
  const path = yield* Path.Path;
  const homeDir = yield* HostProcess.HomeDirectory;
  const rawAgentsHome = input.environment.DSH_AGENTS_HOME?.trim();
  const agentsHome =
    rawAgentsHome && rawAgentsHome.length > 0
      ? path.resolve(expandHomePath(rawAgentsHome, homeDir))
      : path.join(homeDir, ".agents");

  const roots: ReadonlyArray<{ readonly dir: string; readonly scope: "project" | "user" }> = [
    { dir: path.join(input.cwd, ".dsh", "skills"), scope: "project" },
    { dir: path.join(input.cwd, ".agents", "skills"), scope: "project" },
    { dir: path.join(input.dshHome, "skills"), scope: "user" },
    { dir: path.join(agentsHome, "skills"), scope: "user" },
  ];

  const byName = new Map<string, ServerProviderSkill>();
  for (const root of roots) {
    const entries = yield* scanSkillRoot(root.dir, root.scope);
    for (const skill of entries) {
      if (!byName.has(skill.name)) {
        byName.set(skill.name, skill);
      }
    }
  }
  return [...byName.values()].toSorted((a, b) => a.name.localeCompare(b.name));
});
