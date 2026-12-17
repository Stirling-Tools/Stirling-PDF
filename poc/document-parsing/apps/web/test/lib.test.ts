import { describe, expect, it } from "vitest";
import { precomputedKeys, parseQuery } from "../src/api/client";
import { modeAvailability, runAvailability } from "../src/lib/availability";
import { chunkDocument, toMarkdown } from "../src/lib/fastParser";
import { normalizeFacts } from "../src/lib/facts";
import { parseInline, parseMarkdown } from "../src/lib/markdown";
import { blockColor, confidenceBand, engineColor, TYPE_COLORS } from "../src/lib/palette";
import { tableModel, tableToCsv } from "../src/lib/tables";
import { orderAgreement, orderSequences } from "../src/lib/viewModel";
import type { Capabilities } from "../src/types";
import { FIXTURE } from "./fixture";

const table = FIXTURE.blocks.find((b) => b.type === "table")!;

describe("tables", () => {
  it("builds a grid that knows which cells a span covers", () => {
    const m = tableModel(table.cells!);
    expect([m.rows, m.cols]).toEqual([3, 3]);
    expect([...m.covered]).toEqual(["2:1", "2:2"]);
  });

  it("writes RFC 4180 CSV", () => {
    expect(tableToCsv(table.cells!)).toBe('Item,Qty,Price\r\n"Widget, large",2,500\r\n"Note: ""fragile""",,');
  });
});

describe("markdown and chunks from the fast-parser package", () => {
  it("renders our fixture and parses back into blocks and inline marks", () => {
    const md = toMarkdown(FIXTURE);
    expect(md).toContain("Invoice 2041");
    const kinds = parseMarkdown(md).map((n) => n.kind);
    expect(kinds.slice(0, 2)).toEqual(["page", "heading"]);
    expect(kinds).toContain("table");
    expect(parseInline("a **b** `c` *d*").map((p) => p.kind)).toEqual(["text", "bold", "text", "code", "text", "em"]);
  });

  it("chunks with block ids that point back at the page", () => {
    const chunks = chunkDocument(FIXTURE);
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.flatMap((c) => c.blockIds)).toContain("b5");
  });
});

describe("facts", () => {
  it("normalises the fast parser shape and tolerates junk", () => {
    const f = normalizeFacts(FIXTURE.facts);
    expect(f.hiddenText[0].reason).toBe("white");
    expect(f.signatures.fields).toHaveLength(1);
    expect(f.tagged).toBe(false);
    const empty = normalizeFacts("junk");
    expect([empty.outline, empty.formFields, empty.tagged]).toEqual([[], [], null]);
  });
});

describe("palette", () => {
  it("colours by type, engine and confidence with a no-score bucket", () => {
    const b = FIXTURE.blocks[2];
    expect(blockColor(b, "type")).toBe(TYPE_COLORS.paragraph);
    expect(blockColor(b, "confidence")).toBe(confidenceBand(null).color);
    expect(confidenceBand(0.9).id).toBe("high");
    expect(confidenceBand(0.6).id).toBe("medium");
    expect(confidenceBand(0.1).id).toBe("low");
    expect(engineColor("layout-something")).toMatch(/^(#|hsl)/);
  });
});

describe("orders", () => {
  it("reads named orders and scores agreement", () => {
    const o = orderSequences(FIXTURE);
    expect(Object.keys(o)).toEqual(["order-xycut", "order-pp"]);
    expect(orderAgreement(o["order-xycut"], o["order-xycut"])).toBe(1);
    expect(orderAgreement(o["order-xycut"], o["order-pp"])).toBe(0.25);
  });
});

describe("availability and queries", () => {
  const caps: Capabilities = { modes: [{ id: "layout", available: false, reason: "engine down", runtimes: ["server"] }], models: [] };

  it("keeps browser fast available even with no gateway", () => {
    expect(runAvailability(null, "offline", { mode: "fast", runtime: "browser", layoutModel: "heron" }).available).toBe(true);
    expect(runAvailability(null, "offline", { mode: "fast", runtime: "server", layoutModel: "heron" }).available).toBe(false);
    expect(modeAvailability(caps, null, "layout")).toEqual({ available: false, reason: "engine down" });
    expect(modeAvailability(caps, null, "ocr").available).toBe(false);
  });

  it("builds parse queries and precomputed keys", () => {
    expect(parseQuery({ mode: "layout", runtime: "browser", layoutModel: "pp" })).toBe("mode=layout&runtime=server&layoutModel=pp");
    expect(parseQuery({ mode: "ocr", runtime: "browser", layoutModel: "pp" })).toBe("mode=ocr&runtime=server");
    expect(precomputedKeys({ mode: "layout", runtime: "server", layoutModel: "heron" })).toEqual(["layout-heron", "layout"]);
  });
});
