// @vitest-environment node
import { expect, test } from "vitest";
import {
  editorStores,
  servePdfiumWasm,
} from "@editor/tools/pdfTextEditor/__tests__/editorStores";
import {
  buildClassicPdf,
  streamBody,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";
import { fallbackFamilyFor } from "@editor/tools/pdfTextEditor/util/fontCapability";
import { familyOf } from "@editor/tools/pdfTextEditor/util/fontFamily";

servePdfiumWasm();
const { storeWith, fixture } = editorStores();

/** The id of the font of a one-line page drawn in `baseFont`, which the PDF names but does not embed. */
async function fontIdNamed(baseFont: string): Promise<string> {
  const store = await storeWith(
    buildClassicPdf(
      [
        { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
        { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
        {
          num: 3,
          body:
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R " +
            "/Resources << /Font << /F1 5 0 R >> >> >>",
        },
        {
          num: 4,
          body: streamBody("", "BT /F1 12 Tf 72 700 Td (Body text) Tj ET\n"),
        },
        {
          num: 5,
          body: `<< /Type /Font /Subtype /TrueType /BaseFont /${baseFont} >>`,
        },
      ],
      1,
    ),
  );
  return store.document!.page(0).runs[0].fontId;
}

test.each([
  ["Courier", "Courier"],
  ["Times-Roman", "Times-Roman"],
  ["Arial,Bold", "Helvetica-Bold"],
  ["Georgia-Italic", "Times-Italic"],
])(
  "a font named %s but not embedded keeps its name, and its edits fall back to %s",
  async (baseFont, fallback) => {
    const fontId = await fontIdNamed(baseFont);

    expect(familyOf(fontId)).toBe(baseFont);
    expect(fallbackFamilyFor(fontId)).toBe(fallback);
  },
);

test("a name in bytes that are not UTF-8 is left to the stand-in's", async () => {
  // SimSun's Chinese name in GBK, then in UTF-8.
  expect(familyOf(await fontIdNamed("#CB#CE#CC#E5"))).toMatch(/^Chrome? /);
  expect(familyOf(await fontIdNamed("#E5#AE#8B#E4#BD#93"))).toBe("宋体");
});

test("an embedded font keeps the family in its own name table", async () => {
  const store = await fixture("mushroom-life.pdf");
  const families = store.document!.page(0).runs.map((r) => familyOf(r.fontId));

  expect(families).toContain("LMRoman12");
});
