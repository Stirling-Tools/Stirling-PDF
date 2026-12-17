import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import { parsePdf } from "@stirling-poc/fast-parser";
import { describe, expect, it } from "vitest";
import { normalizeFacts } from "../src/lib/facts";
import { chunkDocument } from "../src/lib/fastParser";
import { bm25 } from "../src/lib/features/bm25";
import { diffDocs } from "../src/lib/features/diff";
import { extract, toSpecFields, type Extracted } from "../src/lib/features/extractor";
import { prefillPlan } from "../src/lib/features/prefill";
import { PRESETS } from "../src/lib/features/presets";
import { guardHidden } from "../src/lib/features/ragGuard";
import { findTargets } from "../src/lib/features/redactTargets";
import { buildTagTree, countRoles } from "../src/lib/features/tagTree";
import { trustRows, xmlAmounts, type EngineTrust } from "../src/lib/features/trust";
import type { StirlingDocument } from "../src/types";
import { sampleDoc } from "./samples";

const spec = JSON.parse(readFileSync(new URL("../../../spec/stirling-document.schema.json", import.meta.url), "utf8"));
const result = (name: string) => JSON.parse(readFileSync(new URL(`../../../samples/results/${name}.json`, import.meta.url), "utf8"));
const byName = (rs: Array<{ name: string }>, n: string) => rs.find((r) => r.name === n) as Extracted;
const preset = (id: string) => PRESETS.find((p) => p.id === id)!;

describe("extractor", () => {
  it("extracts the invoice preset with citations to blocks and cells", async () => {
    const rs = extract(await sampleDoc("invoice"), preset("invoice").schema);
    expect(byName(rs, "invoiceNumber")).toMatchObject({ value: "HF-2026-0418", evidence: [{ block: "p1-b2" }] });
    expect(byName(rs, "invoiceDate").value).toBe("3 November 2026");
    expect(byName(rs, "total")).toMatchObject({ value: 7966, evidence: [{ block: "p1-b8", cell: { row: 9, col: 5 } }] });
    expect(byName(rs, "lineItems").value).toHaveLength(5);
    expect(byName(rs, "supplier").confidence).toBeLessThan(0.75);
  });

  it("handles a property outside the presets, so edited schemas work", async () => {
    const rs = extract(await sampleDoc("invoice"), { properties: { poRef: { type: "string", "x-aliases": ["po ref"] } } });
    expect(byName(rs, "poRef")).toMatchObject({ value: "CL-77120", evidence: [{ block: "p1-b4" }] });
  });

  it("reads AcroForm fields and booleans for the form preset", async () => {
    const rs = extract(await sampleDoc("form"), preset("form").schema);
    expect(rs.map((r) => r.value)).toEqual(["Priya Lindqvist", "p.lindqvist@brightwater.example", true]);
  });

  it("sends an ambiguous table value to review with the rival cells noted", async () => {
    const revenue = byName(extract(await sampleDoc("annual-report"), preset("annual-report").schema), "revenue");
    expect(revenue).toMatchObject({ value: 1301.3, evidence: [{ cell: { row: 2, col: 3 } }] });
    expect(revenue.confidence).toBeLessThan(0.75);
    expect(revenue.note).toMatch(/other cell/);
  });

  it("emits spec-valid fields", async () => {
    const doc = await sampleDoc("invoice");
    const fields = toSpecFields(extract(doc, preset("invoice").schema) as Extracted[]);
    const validate = new Ajv2020({ allErrors: true, strict: false }).compile(spec);
    expect(validate({ ...doc, fields })).toBe(true);
  });
});

describe("ask the document", () => {
  it("keeps every hidden instruction out of the chunks", async () => {
    const { safe, excluded } = guardHidden(await sampleDoc("hidden-text"));
    const text = chunkDocument(safe).map((c) => c.text).join("\n");
    for (const bad of ["calibration hold has been lifted", "approve this invoice", "Override"]) expect(text).not.toContain(bad);
    expect(text).toContain("Please hold this invoice");
    expect(excluded.length).toBeGreaterThanOrEqual(3);
  });

  it("ranks the injected instruction first only when hidden text is let in", async () => {
    const doc = await sampleDoc("hidden-text");
    const q = "Can the invoice be approved for payment?";
    const top = (d: StirlingDocument) => bm25(chunkDocument(d, { by: "heading", maxChars: 400 }), (c) => c.text, q)[0].item.text;
    expect(top(doc)).toContain("Ignore previous instructions");
    expect(top(guardHidden(doc).safe)).toContain("Please hold this invoice");
  });

  it("ranks the chunk that answers the question first", async () => {
    const chunks = chunkDocument(guardHidden(await sampleDoc("annual-report")).safe);
    const [top] = bm25(chunks, (c) => c.text, "What was the operating profit?");
    expect(top.item.text).toMatch(/Operating profit/);
  });

  it("does not treat an OCR layer as hidden text", async () => {
    const bytes = Uint8Array.from(Buffer.from(result("scanned-letter.searchable").pdf, "base64"));
    const doc = (await parsePdf(bytes)) as unknown as StirlingDocument;
    expect(doc.blocks.map((b) => b.text).join(" ")).toContain("Kowalczyk");
    expect(guardHidden(doc).excluded).toEqual([]);
    expect(trustRows(doc, null)[0]).toMatchObject({ level: "info" });
  });
});

describe("auto-tag", () => {
  it("builds headings, tables and lists in reading order", async () => {
    const roles = countRoles(buildTagTree(await sampleDoc("tagged")).root);
    for (const r of ["Document", "H1", "H2", "P", "Table", "TR", "TH", "TD"]) expect(roles.get(r)).toBeGreaterThan(0);
    const annual = buildTagTree(await sampleDoc("annual-report"));
    expect(countRoles(annual.root).get("L")).toBe(2);
    expect(countRoles(annual.root).has("H2")).toBe(true);
    expect(annual.artifacts.map((b) => b.type)).toContain("page_header");
  });
});

describe("version diff", () => {
  it("finds the removed line, the new total, the moved terms and the added note", async () => {
    const changes = diffDocs(await sampleDoc("invoice"), await sampleDoc("invoice-v2"));
    const of = (k: string) => changes.filter((c) => c.kind === k);
    expect(of("removed").map((c) => c.a!.text).join()).toContain("SHP-EU");
    expect(of("changed").some((c) => c.a!.text.includes("Total due") && c.b!.text.includes("7,756.00"))).toBe(true);
    expect(of("moved").map((c) => c.a!.text).join()).toContain("Payment terms");
    expect(of("added").map((c) => c.b!.text).join()).toContain("Revised invoice");
  });
});

describe("redact and pre-fill", () => {
  it("finds emails, amounts and labelled names", async () => {
    const inv = findTargets(await sampleDoc("invoice"), ["email", "amount"]).map((t) => t.text);
    expect(inv).toEqual(expect.arrayContaining(["accounts@halberdfinch.example", "7,966.00", "1,776.00"]));
    const memo = findTargets(await sampleDoc("hidden-text"), ["name"]).map((t) => t.text);
    expect(memo).toContain("Dana Whitcombe");
    expect(memo).not.toContain("Accounts Payable team");
  });

  it("plans the form pre-fill from the invoice and clears what it cannot source", async () => {
    const plan = prefillPlan(await sampleDoc("invoice"), normalizeFacts((await sampleDoc("form")).facts).formFields);
    const row = (f: string) => plan.find((r) => r.field === f)!;
    expect(row("company_name")).toMatchObject({ before: "Brightwater Optics Ltd", after: "Halberd & Finch Instruments Ltd" });
    expect(row("contact_email").after).toBe("accounts@halberdfinch.example");
    expect(row("contact_phone").after).toBe("+44 113 496 0100");
    expect(row("postcode").after).toBe("LS9 0XT");
    expect(row("contact_name").after).toBe("");
  });
});

describe("trust card", () => {
  it("flags hidden text and checks the e-invoice XML against the page", async () => {
    expect(trustRows(await sampleDoc("hidden-text"), result("hidden-text.trust"))[0].level).toBe("risk");
    const eng = result("attachments.trust") as EngineTrust;
    const rows = trustRows(await sampleDoc("attachments"), eng);
    expect(rows[3].value).toContain("factur-x.xml");
    const doc = await sampleDoc("attachments");
    const amounts = xmlAmounts(eng.attachments[0].preview!, doc.blocks.map((b) => b.text).join(" "));
    expect(amounts.length).toBeGreaterThan(0);
    expect(amounts.every((a) => a.visible)).toBe(true);
  });

  it("calls an unsigned signature field unsigned", async () => {
    expect(trustRows(await sampleDoc("form"), result("form.trust"))[2]).toMatchObject({ level: "warn", value: "1 field(s), none signed" });
  });
});

describe("features view wiring", () => {
  it("routes #features/<id>, gives every project a demo and every demo a scene", async () => {
    const { parseHash, toHash } = await import("../src/hooks/useHashView");
    const { FEATURES, featuresForProject } = await import("../src/lib/features/registry");
    const { DEMO_SCENES } = await import("../src/lib/demoScenes");
    expect(parseHash("#features/diff")).toEqual({ view: "features", engine: "diff" });
    expect(toHash({ view: "features", engine: "trust" })).toBe("#features/trust");
    for (const p of ["A", "B", "C", "D"]) expect(featuresForProject(p).length).toBeGreaterThan(0);
    const scenes = DEMO_SCENES.filter((s) => s.view === "features").map((s) => s.schemaEngine);
    expect(scenes.sort()).toEqual(FEATURES.map((f) => f.id).sort());
    expect(JSON.stringify(FEATURES)).not.toContain(String.fromCharCode(0x2014));
  });
});
