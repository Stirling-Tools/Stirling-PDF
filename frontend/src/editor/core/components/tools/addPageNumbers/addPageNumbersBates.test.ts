import { beforeEach, describe, expect, it, vi } from "vitest";
import { ensureLocalPdfAccess } from "@editor/services/pdfAccessService";
import {
  addPageNumbersFromApiParams,
  addPageNumbersParamsPerFile,
  addPageNumbersToApiParams,
} from "@editor/components/tools/addPageNumbers/useAddPageNumbersOperation";
import {
  defaultParameters,
  MAX_ZERO_PAD,
  validateAddPageNumbersParameters,
  type AddPageNumbersParameters,
} from "@editor/components/tools/addPageNumbers/useAddPageNumbersParameters";

vi.mock("@editor/services/pdfAccessService", () => ({
  ensureLocalPdfAccess: vi.fn(),
}));
const ensureAccess = vi.mocked(ensureLocalPdfAccess);

const bates: AddPageNumbersParameters = {
  ...defaultParameters,
  numberingStyle: "bates",
  batesPrefix: "ABC",
  batesSuffix: "-X",
  batesDigits: 6,
  zeroPad: 2,
  startingNumber: 120,
  position: 9,
  customText: "Page {n}",
  pagesToNumber: "2-3",
};

const pdf = (name: string) =>
  new File(["x"], name, { type: "application/pdf" });

const pagesPerFile = (counts: Record<string, number>) =>
  ensureAccess.mockImplementation(
    async (file) =>
      ({ pageCount: counts[(file as File).name] }) as Awaited<
        ReturnType<typeof ensureLocalPdfAccess>
      >,
  );

beforeEach(() => {
  ensureAccess.mockReset();
});

describe("Bates request", () => {
  it("sends prefix + number + suffix, padded, on every page", () => {
    expect(addPageNumbersToApiParams(bates)).toMatchObject({
      customText: "ABC{n}-X",
      zeroPad: 6,
      startingNumber: 120,
      pagesToNumber: "",
      position: 9,
    });
  });

  it("leaves a page-number request as typed", () => {
    expect(
      addPageNumbersToApiParams({ ...bates, numberingStyle: "pageNumbers" }),
    ).toMatchObject({
      customText: "Page {n}",
      pagesToNumber: "2-3",
      zeroPad: 2,
    });
  });

  it("needs whole numbers the backend can read as ints", () => {
    expect(
      validateAddPageNumbersParameters({ ...bates, batesDigits: 6.5 }),
    ).toBe(false);
    expect(
      validateAddPageNumbersParameters({ ...bates, startingNumber: 1.5 }),
    ).toBe(false);
    expect(
      validateAddPageNumbersParameters({
        ...bates,
        startingNumber: 2_147_483_648,
      }),
    ).toBe(false);
  });

  it("needs between 1 and 15 digits", () => {
    expect(validateAddPageNumbersParameters({ ...bates, batesDigits: 0 })).toBe(
      false,
    );
    expect(
      validateAddPageNumbersParameters({ ...bates, batesDigits: 16 }),
    ).toBe(false);
    expect(validateAddPageNumbersParameters(bates)).toBe(true);
  });
});

describe("Page numbers zero-pad", () => {
  const pageNumbers: AddPageNumbersParameters = {
    ...defaultParameters,
    numberingStyle: "pageNumbers",
  };

  it("needs between 0 and the backend's maximum width", () => {
    expect(
      validateAddPageNumbersParameters({ ...pageNumbers, zeroPad: -1 }),
    ).toBe(false);
    expect(
      validateAddPageNumbersParameters({
        ...pageNumbers,
        zeroPad: MAX_ZERO_PAD + 1,
      }),
    ).toBe(false);
    expect(
      validateAddPageNumbersParameters({ ...pageNumbers, zeroPad: 0 }),
    ).toBe(true);
    expect(
      validateAddPageNumbersParameters({
        ...pageNumbers,
        zeroPad: MAX_ZERO_PAD,
      }),
    ).toBe(true);
  });
});

describe("Saved Bates step", () => {
  it("reopens as Bates", () => {
    expect(
      addPageNumbersFromApiParams(addPageNumbersToApiParams(bates)),
    ).toMatchObject({
      numberingStyle: "bates",
      batesPrefix: "ABC",
      batesSuffix: "-X",
      batesDigits: 6,
      customText: "",
      zeroPad: 0,
      pagesToNumber: "",
      startingNumber: 120,
      position: 9,
    });
  });

  it("reopens other page-number steps as page numbers", () => {
    const pageNumbers = { ...bates, numberingStyle: "pageNumbers" as const };
    for (const step of [
      { ...pageNumbers, customText: "Page {n} of {total}", pagesToNumber: "" },
      { ...pageNumbers, customText: "Page {n}" },
      { ...pageNumbers, customText: "Page {n}", pagesToNumber: "", zeroPad: 0 },
    ]) {
      expect(
        addPageNumbersFromApiParams(addPageNumbersToApiParams(step)),
      ).not.toHaveProperty("numberingStyle");
    }
  });
});

describe("numbering across files", () => {
  it("starts each file one past the last page of the file before it", async () => {
    pagesPerFile({ "a.pdf": 3, "b.pdf": 5, "c.pdf": 2 });

    const perFile = await addPageNumbersParamsPerFile(bates, [
      pdf("a.pdf"),
      pdf("b.pdf"),
      pdf("c.pdf"),
    ]);

    expect(perFile.map((p) => p.startingNumber)).toEqual([120, 123, 128]);
  });

  it("restarts every file for plain page numbers", async () => {
    const params = { ...bates, numberingStyle: "pageNumbers" as const };

    const perFile = await addPageNumbersParamsPerFile(params, [
      pdf("a.pdf"),
      pdf("b.pdf"),
    ]);

    expect(perFile).toEqual([params, params]);
    expect(ensureAccess).not.toHaveBeenCalled();
  });

  it("fails before any upload when a later file would pass the int limit", async () => {
    pagesPerFile({ "a.pdf": 1, "b.pdf": 1 });

    await expect(
      addPageNumbersParamsPerFile({ ...bates, startingNumber: 2_147_483_647 }, [
        pdf("a.pdf"),
        pdf("b.pdf"),
      ]),
    ).rejects.toThrow("Choose a lower start number");
  });

  it("fails when the last file's own pages would pass the int limit", async () => {
    pagesPerFile({ "a.pdf": 3 });

    await expect(
      addPageNumbersParamsPerFile({ ...bates, startingNumber: 2_147_483_646 }, [
        pdf("a.pdf"),
      ]),
    ).rejects.toThrow("Bates numbers can't go past 2147483647");
    await expect(
      addPageNumbersParamsPerFile({ ...bates, startingNumber: 2_147_483_645 }, [
        pdf("a.pdf"),
      ]),
    ).resolves.toHaveLength(1);
  });

  it("fails rather than reuse numbers when a page count is unknown", async () => {
    pagesPerFile({ "a.pdf": 0 });

    await expect(
      addPageNumbersParamsPerFile(bates, [pdf("a.pdf"), pdf("b.pdf")]),
    ).rejects.toThrow("a.pdf");
  });
});
