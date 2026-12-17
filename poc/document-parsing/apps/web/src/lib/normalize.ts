import type { Block, PageInfo, StirlingDocument } from "../types";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function toBlock(raw: unknown, i: number): Block | null {
  if (!isObj(raw)) return null;
  const b = raw as Partial<Block>;
  return {
    ...b,
    id: typeof b.id === "string" && b.id ? b.id : `block-${i}`,
    type: (typeof b.type === "string" ? b.type : "other") as Block["type"],
    page: typeof b.page === "number" ? b.page : 1,
    order: typeof b.order === "number" ? b.order : i,
    text: typeof b.text === "string" ? b.text : "",
    box: isObj(b.box) ? b.box : undefined,
    cells: Array.isArray(b.cells) ? b.cells.filter(isObj) as Block["cells"] : undefined,
  };
}

function toPage(raw: unknown): PageInfo | null {
  if (!isObj(raw) || typeof raw.page !== "number") return null;
  return { ...(raw as unknown as PageInfo), engine: typeof raw.engine === "string" ? raw.engine : "unknown" };
}

// Gateway forwards schema-invalid results with notes; this keeps one odd result from breaking the view.
export function normalizeDoc(raw: unknown): StirlingDocument {
  const d = isObj(raw) ? raw : {};
  const run = isObj(d.run) ? d.run : {};
  return {
    ...(d as Partial<StirlingDocument>),
    schema: "stirling.document",
    version: typeof d.version === "string" ? d.version : "1.0",
    pages: (Array.isArray(d.pages) ? d.pages : []).map(toPage).filter((p): p is PageInfo => p !== null),
    blocks: (Array.isArray(d.blocks) ? d.blocks : []).map(toBlock).filter((b): b is Block => b !== null),
    facts: isObj(d.facts) ? d.facts : undefined,
    fields: isObj(d.fields) ? (d.fields as StirlingDocument["fields"]) : undefined,
    run: { ...run, notes: Array.isArray(run.notes) ? run.notes.map(String) : [] },
  };
}
