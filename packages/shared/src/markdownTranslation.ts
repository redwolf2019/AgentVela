import type { RootContent } from "mdast";
import { parseMarkdownWithMath } from "./markdownMath.ts";

export function markdownTranslationRanges(source: string) {
  const sourceOffset = source.startsWith("\uFEFF") ? 1 : 0;
  const ranges: Array<{ start: number; end: number; text: string }> = [];
  function read(node: RootContent) {
    const position = node.position;
    if (position?.start.offset === undefined || position.end.offset === undefined) return;
    const start = position.start.offset + sourceOffset;
    const end = position.end.offset + sourceOffset;
    if (node.type === "text") {
      for (const match of source.slice(start, end).matchAll(/[^\r\n]+/g)) {
        const text = match[0].trimEnd().replace(/^[\s>]+/, "");
        if (!text) continue;
        const offset = start + match.index + match[0].indexOf(text);
        ranges.push({ start: offset, end: offset + text.length, text });
      }
    } else if ("children" in node) {
      if (node.type === "link" && source[start] !== "[") return;
      if (node.type === "linkReference" && node.referenceType !== "full") return;
      node.children.forEach(read);
    }
  }
  parseMarkdownWithMath(source).children.forEach(read);
  return ranges;
}
