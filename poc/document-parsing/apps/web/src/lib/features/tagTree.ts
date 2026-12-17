import { tableModel } from "../tables";
import type { Block, Box, StirlingDocument } from "../../types";

export interface TagNode {
  role: string;
  key: string;
  text?: string;
  page?: number;
  box?: Box;
  blockId?: string;
  warn?: string;
  children: TagNode[];
}

const ARTIFACT = new Set(["page_header", "page_footer", "page_number"]);
const ROLE: Record<string, string> = { paragraph: "P", key_value: "P", caption: "Caption", footnote: "Note", formula: "Formula", code: "Code", form_field: "Form", checkbox: "Form", signature: "Form", other: "P" };

// Parsed levels are renumbered without gaps (PDF/UA forbids skipping, e.g. H1 to H3).
function heading(b: Block, levels: number[], hasTitle: boolean): string {
  if (b.type === "title") return "H1";
  return `H${Math.min(6, levels.indexOf(b.level ?? 1) + (hasTitle ? 2 : 1))}`;
}

function table(b: Block): TagNode {
  const { grid } = tableModel(b.cells ?? []);
  const rows = grid.map((row, r) => ({
    role: "TR",
    key: `${b.id}-r${r}`,
    page: b.page,
    children: row.filter((c): c is NonNullable<typeof c> => !!c).map((c) => ({ role: c.header || r === 0 ? "TH" : "TD", key: `${b.id}-${c.row}-${c.col}`, text: c.text, page: b.page, box: c.box, blockId: b.id, children: [] })),
  }));
  return { role: "Table", key: b.id, page: b.page, box: b.box, blockId: b.id, children: rows };
}

const leaf = (role: string, b: Block, warn?: string): TagNode => ({ role, key: b.id, text: b.text, page: b.page, box: b.box, blockId: b.id, warn, children: [] });

// PDF/UA-style tree from blocks in reading order; furniture becomes Artifact, list runs become one L.
export function buildTagTree(doc: StirlingDocument): { root: TagNode; artifacts: Block[] } {
  const blocks = [...doc.blocks].sort((a, b) => a.page - b.page || a.order - b.order);
  const hasTitle = blocks.some((b) => b.type === "title");
  const levels = [...new Set(blocks.filter((b) => b.type === "heading").map((b) => b.level ?? 1))].sort((a, b) => a - b);
  const root: TagNode = { role: "Document", key: "doc", children: [] };
  const artifacts: Block[] = [];
  let list: TagNode | null = null;
  for (const b of blocks) {
    if (ARTIFACT.has(b.type)) {
      artifacts.push(b);
      continue;
    }
    if (b.type !== "list_item") list = null;
    if (b.type === "list_item") {
      if (!list) root.children.push((list = { role: "L", key: `L-${b.id}`, page: b.page, children: [] }));
      list.children.push({ role: "LI", key: `LI-${b.id}`, page: b.page, box: b.box, blockId: b.id, children: [leaf("LBody", b)] });
    } else if (b.type === "title" || b.type === "heading") root.children.push(leaf(heading(b, levels, hasTitle), b));
    else if (b.type === "table") root.children.push(table(b));
    else if (b.type === "figure") root.children.push(leaf("Figure", b, "needs alt text: the parse has no description"));
    else root.children.push(leaf(ROLE[b.type] ?? "P", b));
  }
  return { root, artifacts };
}

export function countRoles(node: { role: string; children: Array<{ role: string; children: unknown[] }> }, into = new Map<string, number>()): Map<string, number> {
  into.set(node.role, (into.get(node.role) ?? 0) + 1);
  for (const c of node.children) countRoles(c as never, into);
  return into;
}
