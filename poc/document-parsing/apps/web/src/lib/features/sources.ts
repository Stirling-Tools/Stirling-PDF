import { normalizeFacts } from "../facts";
import { tableModel } from "../tables";
import type { Block, Cell, StirlingDocument } from "../../types";
import { escapeRe, labelScore, parseNumber, unionBoxes, words } from "./text";
import type { Candidate, SchemaProp } from "./extractor";

const DATE = String.raw`\d{1,2} [A-Z][a-z]+ \d{4}|\d{1,2}/\d{1,2}/\d{2,4}|\d{4}-\d{2}-\d{2}`;
const NUMBER = String.raw`(?:[A-Z]{3} ?)?[£€$]?\(?-?\d[\d,]*(?:\.\d+)?\)?`;
const EMAIL = String.raw`[\w.+-]+@[\w-]+(?:\.[\w-]+)+`;
const ID = String.raw`[A-Z0-9][A-Z0-9/-]*\d[A-Z0-9/-]*`;
const TEXT = String.raw`[^:|\n]{2,60}?(?=\s+[A-Z][\w ]{0,20}:|$|\s*\|)`;
const ORG = /([A-Z][\w&.,' -]{2,60}?\b(?:Ltd|Limited|GmbH|plc|PLC|SAS|BV|Inc|LLC|AG))\b/;

export const ID_WORDS = new Set(["number", "no", "ref", "id", "code", "reference"]);

export function valuePattern(prop: SchemaProp, aliases: string[]): string {
  if (prop.format === "date") return DATE;
  if (prop.format === "email") return EMAIL;
  if (prop.type === "number" || prop.type === "integer") return NUMBER;
  if (aliases.some((a) => words(a).some((w) => ID_WORDS.has(w)))) return ID;
  return TEXT;
}

const ordered = (doc: StirlingDocument) => [...doc.blocks].sort((a, b) => a.page - b.page || a.order - b.order);

// AcroForm fields whose name carries an alias: the strongest source, a form states its own labels.
export function fromFormFields(doc: StirlingDocument, aliases: string[]): Candidate[] {
  const out: Candidate[] = [];
  for (const f of normalizeFacts(doc.facts).formFields) {
    const [score, idx] = aliases.map((a, i) => [labelScore(a, f.name), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1])[0];
    if (score < 0.7) continue;
    const blk = doc.blocks.find((b) => b.text.startsWith(`${f.name}:`));
    out.push({ raw: f.value, confidence: 0.55 + 0.4 * score - 0.03 * idx, method: `form field ${f.name}`, evidence: [{ block: blk?.id ?? "", page: f.page, box: f.box ?? blk?.box }] });
  }
  return out;
}

// "Label: value" inside any block; key_value blocks score higher than running text.
export function fromLabels(doc: StirlingDocument, prop: SchemaProp, aliases: string[]): Candidate[] {
  const out: Candidate[] = [];
  const pattern = valuePattern(prop, aliases);
  for (const b of ordered(doc)) {
    if (b.type === "table") continue;
    aliases.forEach((alias, i) => {
      const re = new RegExp(String.raw`(?:^|[^\w])${escapeRe(alias).replace(/ /g, String.raw`\s+`)}\s*[:#]\s*(${pattern})`, "gi");
      for (const m of b.text.matchAll(re)) {
        const base = b.type === "key_value" ? 0.9 : 0.8;
        out.push({ raw: m[1].trim(), confidence: base - i * 0.02, method: `label "${alias}"`, evidence: [{ block: b.id, page: b.page, box: b.box }] });
      }
    });
  }
  return out;
}

const isPercent = (c: Cell) => /%/.test(c.text);
type Grid = Array<Array<Cell | null>>;

// Flagged header rows, else every row above the first one holding a number.
export function headerRows(grid: Grid): Grid {
  const flagged = grid.filter((row) => row.some((c) => c?.header));
  if (flagged.length) return flagged;
  const firstNum = grid.findIndex((row) => row.slice(1).some((c) => c && !isPercent(c) && parseNumber(c.text) !== null));
  return grid.slice(0, Math.max(firstNum, 0));
}
const cellEvidence = (b: Block, c: Cell) => ({ block: b.id, page: b.page, box: c.box, cell: { row: c.row, col: c.col } });

// Table rows labelled with an alias; with several numeric cells, a "Total" column wins.
export function fromTableRows(doc: StirlingDocument, aliases: string[]): Candidate[] {
  const out: Candidate[] = [];
  for (const b of doc.blocks.filter((x) => x.type === "table" && x.cells?.length)) {
    const { grid } = tableModel(b.cells!);
    const headers = headerRows(grid);
    for (const row of grid) {
      const label = row.find((c) => c && c.text.trim());
      if (!label || headers.includes(row)) continue;
      const score = Math.max(...aliases.map((a) => labelScore(a, label.text)));
      if (score < 0.7) continue;
      const nums = row.filter((c): c is Cell => !!c && c !== label && !isPercent(c) && parseNumber(c.text) !== null);
      if (!nums.length) continue;
      const totalCol = nums.find((c) => headers.some((h) => /total/i.test(h[c.col]?.text ?? "")));
      const pick = totalCol ?? nums[nums.length - 1];
      const conf = 0.88 * score - 0.05 * Math.min(nums.length - 1, 3);
      out.push({ raw: pick.text, confidence: conf, method: `table row "${label.text}"`, evidence: [cellEvidence(b, pick)], alternatives: nums.length - 1 });
    }
  }
  return out;
}

// Arrays of objects map to a table whose header names at least two item properties.
export function fromTableColumns(doc: StirlingDocument, props: Record<string, SchemaProp>, aliasesOf: (n: string, p: SchemaProp) => string[]): Candidate[] {
  const out: Candidate[] = [];
  for (const b of doc.blocks.filter((x) => x.type === "table" && x.cells?.length)) {
    const { grid } = tableModel(b.cells!);
    const head = headerRows(grid).at(-1);
    if (!head) continue;
    const cols: Record<string, number> = {};
    for (const [name, p] of Object.entries(props)) {
      let best = { col: -1, score: 0.69 };
      head.forEach((c, col) => {
        const s = c ? Math.max(...aliasesOf(name, p).map((a) => labelScore(a, c.text))) : 0;
        if (s > best.score) best = { col, score: s };
      });
      if (best.col >= 0) cols[name] = best.col;
    }
    if (Object.keys(cols).length < 2) continue;
    const heads = headerRows(grid);
    const rows = grid.filter((row) => !heads.includes(row) && Object.entries(cols).every(([n, col]) => {
      const t = row[col]?.text ?? "";
      return t.trim() && (props[n].type !== "number" || parseNumber(t) !== null);
    }));
    if (!rows.length) continue;
    const raw = rows.map((row) => Object.fromEntries(Object.entries(cols).map(([n, col]) => [n, row[col]!.text])));
    const evidence = rows.map((row) => ({ block: b.id, page: b.page, box: unionBoxes(row.map((c) => c?.box)), cell: { row: row.find(Boolean)!.row, col: 0 } }));
    out.push({ raw, confidence: 0.85, method: `table columns ${Object.keys(cols).join(", ")}`, evidence });
  }
  return out;
}

// Type-only guesses with no label: they always land in the review queue.
export function fromType(doc: StirlingDocument, prop: SchemaProp): Candidate[] {
  const isTitle = (b: Block) => (b.type === "title" ? 0 : 1);
  const blocks = ordered(doc).sort((a, b) => isTitle(a) - isTitle(b));
  const first = (re: RegExp, conf: (b: Block) => number, method: string): Candidate[] => {
    for (const b of blocks) {
      const m = b.text.match(re);
      if (m) return [{ raw: m[1] ?? m[0], confidence: conf(b), method, evidence: [{ block: b.id, page: b.page, box: b.box }] }];
    }
    return [];
  };
  if (prop.format === "organisation") return first(ORG, (b) => (b.type === "title" ? 0.72 : 0.5), "organisation name by suffix");
  if (prop.format === "email") return first(new RegExp(EMAIL), () => 0.5, "first email address");
  if (prop.format === "phone") return first(PHONE, () => 0.6, "first phone number");
  if (prop.format === "postcode") return first(UK_POSTCODE, () => 0.6, "first UK postcode");
  if (prop.format === "year") return first(/\b((?:19|20)\d{2})\b/, (b) => (b.type === "title" ? 0.7 : 0.5), "year in the title");
  return [];
}

export const PHONE = /(\+\d{1,3}(?: ?\d{2,4}){2,4})/;
export const UK_POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2})\b/;
