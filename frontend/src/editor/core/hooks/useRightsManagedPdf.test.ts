// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAttachmentEditableFiles } from "@editor/hooks/tools/addAttachments/useAttachmentEditableFiles";
import { useReadablePdf } from "@editor/hooks/useReadablePdf";
import {
  useRightsManagedPdf,
  useRightsManagedThumbnail,
} from "@editor/hooks/useRightsManagedPdf";
import { createStirlingFile } from "@editor/types/fileContext";
import {
  pdfFile,
  rememberSessionPassword,
} from "@editor/tests/utils/protectedPdfFixtures";
import { turnPurviewOff } from "@editor/tests/utils/purviewSwitch";

vi.mock("@editor/services/apiClient", () => ({
  default: { post: vi.fn(), get: vi.fn() },
}));

afterEach(turnPurviewOff);

describe("Purview hooks with the feature off", () => {
  it("answer at once, from one render, without reading the file", async () => {
    const file = createStirlingFile(pdfFile("%PDF-1.7 /MicrosoftIRMServices"));
    const read = vi.spyOn(file, "arrayBuffer");
    const slice = vi.spyOn(file, "slice");
    const files = [file];
    let renders = 0;
    const { result } = renderHook(() => {
      renders++;
      return {
        state: useRightsManagedPdf(file, { openWithOnlyAccount: true }),
        readable: useReadablePdf(file),
        editable: useAttachmentEditableFiles(files),
        thumbnail: useRightsManagedThumbnail(file.fileId),
      };
    });
    const first = result.current;
    await act(async () => {});

    expect(first.state).toEqual({ status: "none" });
    expect(first.readable).toEqual({ file });
    expect(first.editable).toBe(files);
    expect(first.thumbnail).toBeUndefined();
    expect(renders).toBe(1);
    expect(read).not.toHaveBeenCalled();
    expect(slice).not.toHaveBeenCalled();
  });

  it("leave previews of password-protected PDFs without the session password", () => {
    const file = createStirlingFile(pdfFile("%PDF-1.7 locked"));
    rememberSessionPassword(file, "secret");
    const { result } = renderHook(() => useReadablePdf(file));
    expect(result.current).toEqual({ file });
  });
});
