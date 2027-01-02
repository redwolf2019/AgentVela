import type { OrchestrationV2FileChangeDetail, OrchestrationV2TurnItem } from "@t3tools/contracts";

export function formatWorkspaceRelativePath(
  filePath: string,
  workspaceRoot: string | null | undefined,
): string {
  const normalizedPath = filePath.replaceAll("\\", "/");
  if (!workspaceRoot) return normalizedPath;
  const normalizedRoot = workspaceRoot.replaceAll("\\", "/").replace(/\/+$/, "");
  if (normalizedRoot.length === 0) return normalizedPath;
  if (normalizedPath === normalizedRoot) return ".";
  if (normalizedPath.startsWith(`${normalizedRoot}/`)) {
    return normalizedPath.slice(normalizedRoot.length + 1);
  }
  return normalizedPath;
}

export function formatFileChangeLine(
  change: OrchestrationV2FileChangeDetail,
  workspaceRoot: string | null | undefined,
): string {
  const path = formatWorkspaceRelativePath(change.path, workspaceRoot);
  const oldPath = change.oldPath
    ? `${formatWorkspaceRelativePath(change.oldPath, workspaceRoot)} → `
    : "";
  const fileType =
    change.fileType || change.mimeType
      ? ` (${[change.fileType, change.mimeType].filter(Boolean).join(", ")})`
      : "";
  return `${change.operation} ${oldPath}${path}${fileType}`;
}

export function safeExternalWebUrl(url: string | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export type InlineThoughtToken =
  | { readonly key: string; readonly kind: "text"; readonly text: string }
  | { readonly key: string; readonly kind: "bold"; readonly text: string }
  | { readonly key: string; readonly kind: "italic"; readonly text: string }
  | { readonly key: string; readonly kind: "code"; readonly text: string };

const INLINE_THOUGHT_PATTERN = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;

export function parseInlineThoughtTokens(source: string): ReadonlyArray<InlineThoughtToken> {
  if (!source) return [];
  const tokens: InlineThoughtToken[] = [];
  let cursor = 0;
  for (const match of source.matchAll(INLINE_THOUGHT_PATTERN)) {
    const start = match.index;
    const raw = match[0];
    if (start > cursor) {
      tokens.push({ key: `${cursor}:t`, kind: "text", text: source.slice(cursor, start) });
    }
    if (raw.startsWith("`") && raw.endsWith("`")) {
      tokens.push({ key: `${start}:c`, kind: "code", text: raw.slice(1, -1) });
    } else if (raw.startsWith("**") && raw.endsWith("**")) {
      tokens.push({ key: `${start}:b`, kind: "bold", text: raw.slice(2, -2) });
    } else {
      tokens.push({ key: `${start}:i`, kind: "italic", text: raw.slice(1, -1) });
    }
    cursor = start + raw.length;
  }
  if (cursor < source.length) {
    tokens.push({ key: `${cursor}:t`, kind: "text", text: source.slice(cursor) });
  }
  return tokens;
}

export function keyedItems<T>(
  items: ReadonlyArray<T>,
  baseKey: (item: T) => string,
): ReadonlyArray<{ readonly key: string; readonly item: T }> {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = baseKey(item);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return { key: count === 1 ? base : `${base}#${count}`, item };
  });
}

export function hasStructuredWorkItemInspector(item: OrchestrationV2TurnItem): boolean {
  return item.type === "file_change" || item.type === "file_search" || item.type === "web_search";
}
