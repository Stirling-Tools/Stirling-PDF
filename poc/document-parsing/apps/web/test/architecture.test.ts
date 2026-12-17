import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as A from "../src/lib/architecture";
import { parseHash, toHash } from "../src/hooks/useHashView";
import { GAPS } from "../src/lib/schemaMaps";

const md = readFileSync(new URL("../../../ARCHITECTURE.md", import.meta.url), "utf8");
const review = readFileSync(new URL("../../../docs/fable-review.md", import.meta.url), "utf8");

function gaps(nodes: A.SpecNode[]): string[] {
  return nodes.flatMap((n) => [...(n.gap ? [n.gap] : []), ...gaps(n.children ?? [])]);
}

describe("architecture data", () => {
  it("has the eleven requested sections in order", () => {
    expect(A.SECTIONS.map((s) => s.label)).toEqual(["What we build", "Principles", "The spec", "Engine contracts", "Pipeline", "Where it runs", "Hardware profiles", "Measured", "Projects", "Risks", "Review"]);
  });

  it("mirrors ARCHITECTURE.md project estimates and measured speeds", () => {
    for (const p of A.PROJECTS) expect(md).toContain(`| ${p.estimate} |`);
    for (const m of A.MEASURED) expect(md).toContain(m.speed);
    expect(md).toContain("DISABLE_ADDITIONAL_FEATURES=true");
    for (const r of A.RISKS.slice(1, 2)) expect(md.toLowerCase()).toContain(r.toLowerCase());
  });

  it("quotes the review verdict and covers its five changes", () => {
    expect(review.replace(/\s+/g, " ")).toContain(A.REVIEW.verdict.slice(0, 60));
    expect(A.REVIEW.changes).toHaveLength(5);
    expect(A.REVIEW.unsupported).toHaveLength(9);
  });

  it("links spec gaps only to gaps the Schemas view lists", () => {
    const ids = GAPS.map((g) => g.id) as string[];
    for (const g of gaps(A.SPEC_TREE)) expect(ids).toContain(g);
  });

  it("names every requested ticket", () => {
    expect(Object.keys(A.TICKETS)).toEqual(["ENG-1160", "ENG-1161", "ENG-1162", "ENG-1163", "ENG-1164", "ENG-1165"]);
    for (const p of A.PROJECTS) for (const t of p.tickets) expect(A.TICKETS[t]).toBeDefined();
  });

  it("has no em dashes", () => {
    expect(JSON.stringify(A)).not.toContain("\u2014");
  });
});

describe("hash routes", () => {
  it("round-trips the three views", () => {
    expect(parseHash("#architecture/pipeline")).toEqual({ view: "architecture", engine: "pipeline" });
    expect(parseHash("#schemas/docling")).toEqual({ view: "schemas", engine: "docling" });
    expect(parseHash("#whatever")).toEqual({ view: "parse", engine: null });
    expect(toHash({ view: "architecture", engine: "spec" })).toBe("#architecture/spec");
  });
});
