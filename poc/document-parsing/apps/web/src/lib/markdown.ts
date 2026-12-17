export type MdNode =
  | { kind: "heading"; level: number; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "table"; rows: string[][] }
  | { kind: "code"; text: string }
  | { kind: "page"; page: number }
  | { kind: "para"; text: string };

const isTableLine = (l: string) => /^\s*\|.*\|\s*$/.test(l);
const isSepLine = (l: string) => /^\s*\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(l);
const isListLine = (l: string) => /^\s*([-*+]|\d+[.)])\s+/.test(l);

function splitRow(l: string): string[] {
  return l.trim().slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

function takeWhile(lines: string[], start: number, test: (l: string) => boolean): number {
  let i = start;
  while (i < lines.length && test(lines[i])) i++;
  return i;
}

// Small block parser for our own Markdown; no raw HTML, so nothing to sanitise.
export function parseMarkdown(md: string): MdNode[] {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: MdNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    const comment = l.trim().match(/^<!--(.*)-->$/);
    if (!l.trim()) {
      i++;
    } else if (comment) {
      // The package marks page starts with <!-- page N -->; other comments are dropped.
      const page = comment[1].match(/page\s+(\d+)/);
      if (page) out.push({ kind: "page", page: Number(page[1]) });
      i++;
    } else if (l.startsWith("```")) {
      const end = takeWhile(lines, i + 1, (x) => !x.startsWith("```"));
      out.push({ kind: "code", text: lines.slice(i + 1, end).join("\n") });
      i = end + 1;
    } else if (/^#{1,6}\s/.test(l)) {
      const level = l.match(/^#+/)![0].length;
      out.push({ kind: "heading", level, text: l.slice(level).trim() });
      i++;
    } else if (isTableLine(l)) {
      const end = takeWhile(lines, i, isTableLine);
      const rows = lines.slice(i, end).filter((x) => !isSepLine(x)).map(splitRow);
      out.push({ kind: "table", rows });
      i = end;
    } else if (isListLine(l)) {
      const end = takeWhile(lines, i, isListLine);
      out.push({ kind: "list", items: lines.slice(i, end).map((x) => x.replace(/^\s*([-*+]|\d+[.)])\s+/, "")) });
      i = end;
    } else {
      const end = takeWhile(lines, i, (x) => !!x.trim() && !x.startsWith("```") && !/^#{1,6}\s/.test(x) && !isTableLine(x));
      out.push({ kind: "para", text: lines.slice(i, Math.max(end, i + 1)).join(" ") });
      i = Math.max(end, i + 1);
    }
  }
  return out;
}

export type InlinePart = { kind: "text" | "bold" | "em" | "code"; text: string };

export function parseInline(s: string): InlinePart[] {
  const parts: InlinePart[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g;
  let last = 0;
  for (const m of s.matchAll(re)) {
    if (m.index! > last) parts.push({ kind: "text", text: s.slice(last, m.index) });
    const tok = m[0];
    if (tok.startsWith("**")) parts.push({ kind: "bold", text: tok.slice(2, -2) });
    else if (tok.startsWith("`")) parts.push({ kind: "code", text: tok.slice(1, -1) });
    else parts.push({ kind: "em", text: tok.slice(1, -1) });
    last = m.index! + tok.length;
  }
  if (last < s.length) parts.push({ kind: "text", text: s.slice(last) });
  return parts;
}
