import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ENGINE_SCHEMAS, GAPS, STATUS_ORDER, enginesWithGap, statusCounts } from "../src/lib/schemaMaps";

type Node = { $ref?: string; properties?: Record<string, Node>; items?: Node; additionalProperties?: boolean };
const schema = JSON.parse(readFileSync(new URL("../../../spec/stirling-document.schema.json", import.meta.url), "utf8")) as Node & { $defs: Record<string, Node> };

function deref(n: Node): Node {
  return n.$ref ? schema.$defs[n.$ref.split("/").pop()!] : n;
}

// Walks "blocks[].cells[].row"; an open object (no properties) accepts any deeper key.
function resolves(path: string): boolean {
  let node: Node = schema;
  for (const raw of path.split(".")) {
    const key = raw.replace(/\[\]$/, "");
    node = deref(node);
    if (!node.properties) return node.additionalProperties !== false;
    const next = node.properties[key];
    if (!next) return false;
    node = deref(next);
    if (raw.endsWith("[]")) {
      if (!node.items) return false;
      node = deref(node.items);
    }
  }
  return true;
}

describe("schemaMaps", () => {
  it("only names fields that exist in our spec", () => {
    const bad = ENGINE_SCHEMAS.flatMap((e) => e.rows.filter((r) => r.ours && !resolves(r.ours)).map((r) => `${e.id}: ${r.ours}`));
    expect(bad).toEqual([]);
  });

  it("rejects paths the spec does not have", () => {
    expect(resolves("blocks[].checked")).toBe(false);
    expect(resolves("blocks[].cells[].rowSpan")).toBe(true);
    expect(resolves("extra.docling.confidence")).toBe(true);
  });

  it("says where every engine's field names were read and has no empty row", () => {
    for (const e of ENGINE_SCHEMAS) {
      expect(e.sources.length, e.id).toBeGreaterThan(0);
      for (const r of e.rows) expect(r.native ?? r.ours, `${e.id} row`).toBeTruthy();
      for (const r of e.rows) if (r.status === "added") expect(r.native, `${e.id}: added rows have no native field`).toBeNull();
    }
  });

  it("covers the requested engines, references included", () => {
    const ids = ENGINE_SCHEMAS.map((e) => e.id);
    for (const id of ["docling", "heron", "pp-plus", "pp-v2", "slanet", "rapidocr", "ffdetr", "vision", "fast", "unstructured", "marker", "opendataloader"]) expect(ids).toContain(id);
    expect(ENGINE_SCHEMAS.filter((e) => e.tier === "reference").map((e) => e.id)).toEqual(["unstructured", "marker", "opendataloader"]);
  });

  it("computes the summary from the rows", () => {
    const docling = ENGINE_SCHEMAS.find((e) => e.id === "docling")!;
    const c = statusCounts(docling.rows);
    expect(STATUS_ORDER.reduce((n, s) => n + c[s], 0)).toBe(docling.rows.length);
    expect(c.dropped).toBeGreaterThan(5);
  });

  it("links every gap to at least one engine that loses that data", () => {
    for (const g of GAPS) expect(enginesWithGap(g.id).length, g.id).toBeGreaterThan(0);
    expect(GAPS.map((g) => g.id)).toEqual(["regions", "relations", "checkbox", "headerKind", "pageScores", "spans", "figure"]);
  });

  it("has no em dashes in any prose", () => {
    expect(JSON.stringify(ENGINE_SCHEMAS) + JSON.stringify(GAPS)).not.toContain("\u2014");
  });
});
