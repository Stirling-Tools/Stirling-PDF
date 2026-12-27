import { describe, expect, test, vi } from "vitest";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import {
  addTagMark,
  removeTagMark,
  type TagMark,
} from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";
import { retagObject } from "@editor/tools/pdfTextEditor/commands/retagObjects";

vi.mock(
  "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks",
  async (original) => ({
    ...(await original<object>()),
    addTagMark: vi.fn(),
    removeTagMark: vi.fn(),
  }),
);

const doc = { module: {}, docPtr: 1 } as unknown as EditorDocument;
const outer: TagMark = { name: "Sect", mcid: null };
const inner: TagMark = { name: "P", mcid: 3 };
const cell: TagMark = { name: "TD", mcid: 9 };

describe("retagObject", () => {
  test("puts back the marks it removed when PDFium will not add the new one", () => {
    vi.mocked(removeTagMark).mockReturnValue(true);
    vi.mocked(addTagMark).mockImplementation(
      (_m, _doc, _ptr, mark) => mark !== cell,
    );
    expect(() =>
      retagObject(doc, { ptr: 7, dropped: [outer, inner] }, cell),
    ).toThrow("PDFium could not tag the content");
    expect(vi.mocked(addTagMark).mock.calls.map((call) => call[3])).toEqual([
      cell,
      outer,
      inner,
    ]);
  });

  test("puts back only the marks it removed when a removal fails", () => {
    vi.mocked(addTagMark).mockClear().mockReturnValue(true);
    vi.mocked(removeTagMark).mockImplementation(
      (_m, _ptr, name) => name === "P",
    );
    expect(() =>
      retagObject(doc, { ptr: 7, dropped: [outer, inner] }, cell),
    ).toThrow("PDFium could not remove a tag");
    expect(vi.mocked(addTagMark).mock.calls.map((call) => call[3])).toEqual([
      inner,
    ]);
  });
});
