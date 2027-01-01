import { describe, expect, it } from "vitest";
import {
  MAX_QR_CONTENT_BYTES,
  defaultParameters,
  isQrContentWithinLimit,
  validateAddStampParameters,
} from "@editor/components/tools/addStamp/useAddStampParameters";
import {
  addStampToApiParams,
  buildAddStampFormData,
} from "@editor/components/tools/addStamp/useAddStampOperation";

const qrParams = (stampText: string) => ({
  ...defaultParameters,
  stampType: "qr" as const,
  stampText,
});

describe("QR stamp parameters", () => {
  it("rejects blank content", () => {
    expect(validateAddStampParameters(qrParams("   "))).toBe(false);
  });

  it("accepts content up to the byte limit", () => {
    expect(
      validateAddStampParameters(qrParams("a".repeat(MAX_QR_CONTENT_BYTES))),
    ).toBe(true);
  });

  it("limits multi-byte content by UTF-8 bytes, not characters", () => {
    const threeByteChars = "日".repeat(Math.ceil(MAX_QR_CONTENT_BYTES / 3) + 1);
    expect(threeByteChars.length).toBeLessThan(MAX_QR_CONTENT_BYTES);
    expect(isQrContentWithinLimit(threeByteChars)).toBe(false);
    expect(validateAddStampParameters(qrParams(threeByteChars))).toBe(false);
  });

  it("sends the content as stampText", () => {
    const apiParams = addStampToApiParams(qrParams("https://example.com"));
    expect(apiParams.stampType).toBe("qr");
    expect(apiParams.stampText).toBe("https://example.com");
  });
});

describe("Custom font stamp FormData", () => {
  const pdfFile = new File(["pdf"], "sample.pdf", { type: "application/pdf" });
  const fontFile = new File(["font"], "CustomFont.ttf", { type: "font/ttf" });

  it("appends customFont when stampType is text and a font file is provided", () => {
    const formData = buildAddStampFormData(
      {
        ...defaultParameters,
        stampType: "text",
        stampText: "Approved",
        customFont: fontFile,
      },
      pdfFile,
    );

    expect(formData.get("fileInput")).toBe(pdfFile);
    expect(formData.get("customFont")).toBe(fontFile);
  });

  it("omits customFont when no font file is selected", () => {
    const formData = buildAddStampFormData(
      {
        ...defaultParameters,
        stampType: "text",
        stampText: "Approved",
      },
      pdfFile,
    );

    expect(formData.get("customFont")).toBeNull();
  });

  it("omits customFont when stampType is image or qr", () => {
    const imageFile = new File(["img"], "logo.png", { type: "image/png" });
    const imageFormData = buildAddStampFormData(
      {
        ...defaultParameters,
        stampType: "image",
        stampImage: imageFile,
        customFont: fontFile,
      },
      pdfFile,
    );
    expect(imageFormData.get("stampImage")).toBe(imageFile);
    expect(imageFormData.get("customFont")).toBeNull();

    const qrFormData = buildAddStampFormData(
      {
        ...defaultParameters,
        stampType: "qr",
        stampText: "https://example.com",
        customFont: fontFile,
      },
      pdfFile,
    );
    expect(qrFormData.get("customFont")).toBeNull();
  });
});
