import type { PDFDocumentProxy } from "../pdf";
import type { Box } from "../../types";
import { unionBoxes } from "./text";
import type { TagNode } from "./tagTree";

interface RawNode {
  role?: string;
  type?: string;
  id?: string;
  children?: RawNode[];
}

interface Span {
  box: Box;
  text: string;
}

// Marked-content id -> box and text, from pdf.js text items between begin/end markers.
async function markedSpans(pdf: PDFDocumentProxy, pageNo: number): Promise<Map<string, Span>> {
  const page = await pdf.getPage(pageNo);
  const [x0, y0, x1, y1] = page.view;
  const W = x1 - x0, H = y1 - y0;
  const content = await page.getTextContent({ includeMarkedContent: true });
  const out = new Map<string, Span>();
  const stack: string[] = [];
  for (const it of content.items as Array<Record<string, unknown>>) {
    if (it.type === "beginMarkedContentProps" || it.type === "beginMarkedContent") stack.push(String(it.id ?? ""));
    else if (it.type === "endMarkedContent") stack.pop();
    else if (typeof it.str === "string" && stack.length && it.str.trim()) {
      const t = it.transform as number[];
      const h = Number(it.height) || Math.hypot(t[2], t[3]);
      const box = { left: (t[4] - x0) / W, top: (y1 - t[5] - h) / H, width: Number(it.width) / W, height: (h * 1.2) / H };
      const id = stack.find(Boolean);
      if (!id) continue;
      const prev = out.get(id);
      out.set(id, { box: unionBoxes([prev?.box, box])!, text: `${prev?.text ?? ""}${it.str}` });
    }
  }
  return out;
}

function convert(n: RawNode, spans: Map<string, Span>, page: number, key: string): TagNode | null {
  if (n.type === "content" || n.type === "object") {
    const s = n.id ? spans.get(n.id) : undefined;
    return s ? { role: "MCID", key, page, box: s.box, text: s.text, children: [] } : null;
  }
  const kids = (n.children ?? []).map((c, i) => convert(c, spans, page, `${key}.${i}`)).filter((c): c is TagNode => !!c);
  const content = kids.filter((k) => k.role === "MCID");
  const children = kids.filter((k) => k.role !== "MCID");
  const text = content.map((k) => k.text).join(" ") || undefined;
  return { role: n.role ?? "?", key, page, text, box: unionBoxes(kids.map((k) => k.box)), children };
}

// The author's own structure tree for page 1 onwards, or null when the PDF is untagged.
export async function readStructTree(pdf: PDFDocumentProxy): Promise<TagNode | null> {
  const roots: TagNode[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const raw = (await (await pdf.getPage(p)).getStructTree()) as RawNode | null;
    if (!raw) continue;
    const node = convert(raw, await markedSpans(pdf, p), p, `s${p}`);
    if (node) roots.push(...(node.role === "Root" ? node.children : [node]));
  }
  return roots.length ? { role: "StructTreeRoot", key: "sroot", children: roots } : null;
}
