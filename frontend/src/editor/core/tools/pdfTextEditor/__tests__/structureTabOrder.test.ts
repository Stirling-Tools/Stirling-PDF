import { describe, expect, test } from "vitest";
import { RawPdf } from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import {
  TabOrderError,
  applyStructureTabOrder,
  readTabOrder,
} from "@editor/tools/pdfTextEditor/pdfdoc/passes/structureTabOrder";
import {
  buildClassicPdf,
  buildXrefStreamPdf,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";

function objects(firstPageExtra = "", secondPageExtra = "") {
  return [
    { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
    { num: 2, body: "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>" },
    {
      num: 3,
      body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ${firstPageExtra}>>`,
    },
    {
      num: 4,
      body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ${secondPageExtra}>>`,
    },
  ];
}

async function parse(bytes: Uint8Array): Promise<RawPdf> {
  return (await RawPdf.parse(bytes))!;
}

describe("applyStructureTabOrder", () => {
  test("sets /Tabs /S on every page that tabs otherwise", async () => {
    const bytes = buildClassicPdf(objects("/Tabs /R ", "/Rotate 90 "), 1);
    expect(readTabOrder(await parse(bytes))).toEqual({
      followsStructure: false,
      writable: true,
    });

    const out = await parse(await applyStructureTabOrder(bytes));
    expect(readTabOrder(out).followsStructure).toBe(true);
    expect(out.objectBody(3)).not.toContain("/Tabs /R");
    expect(out.objectBody(4)).toContain("/Rotate 90");
  });

  test("leaves a file whose pages all tab in structure order byte for byte", async () => {
    const bytes = buildClassicPdf(objects("/Tabs /S ", "/Tabs /S "), 1);
    expect(readTabOrder(await parse(bytes)).followsStructure).toBe(true);
    expect(await applyStructureTabOrder(bytes)).toBe(bytes);
  });

  test("sets it in a cross-reference-stream file", async () => {
    const bytes = buildXrefStreamPdf(objects(), 1);
    const out = await parse(await applyStructureTabOrder(bytes));
    expect(readTabOrder(out).followsStructure).toBe(true);
  });

  test("refuses an encrypted file", async () => {
    const bytes = buildClassicPdf(
      [...objects(), { num: 5, body: "<< /Filter /Standard /V 1 /R 2 >>" }],
      1,
      " /Encrypt 5 0 R",
    );
    expect(readTabOrder(await parse(bytes)).writable).toBe(false);
    await expect(applyStructureTabOrder(bytes)).rejects.toBeInstanceOf(
      TabOrderError,
    );
  });
});
