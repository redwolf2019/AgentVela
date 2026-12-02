import type { RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);
export function markdownTranslationRanges(source: string) {
  const ranges: Array<{ start: number; end: number; text: string }> = [];
  function read(node: RootContent) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) return;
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
  parser.parse(source).children.forEach(read);
  return ranges;
}
