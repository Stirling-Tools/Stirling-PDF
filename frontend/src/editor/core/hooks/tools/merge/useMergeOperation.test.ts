// @vitest-environment jsdom
import { describe, expect, test, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useMergeOperation } from "@editor/hooks/tools/merge/useMergeOperation";
import type { MergeParameters } from "@editor/hooks/tools/merge/useMergeParameters";

// Mock the useToolOperation hook
vi.mock("../shared/useToolOperation", async () => {
  const actual = await vi.importActual("../shared/useToolOperation");
  return {
    ...actual,
    useToolOperation: vi.fn(),
  };
});

// Mock the translation hook
const mockT = vi.fn((key: string) => `translated-${key}`);
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: mockT }),
}));

// Mock the error handler
vi.mock("../../../utils/toolErrorHandler", () => ({
  createStandardErrorHandler: vi.fn(() => "error-handler-function"),
}));

// Import the mocked function
import {
  MultiFileToolOperationConfig,
  ToolOperationHook,
  useToolOperation,
} from "@editor/hooks/tools/shared/useToolOperation";
import {
  mergeFromApiParams,
  mergeToApiParams,
} from "@editor/hooks/tools/merge/useMergeOperation";

describe("useMergeOperation", () => {
  const mockUseToolOperation = vi.mocked(useToolOperation<MergeParameters>);

  const getToolConfig = () =>
    mockUseToolOperation.mock
      .calls[0][0] as MultiFileToolOperationConfig<MergeParameters>;

  const mockToolOperationReturn: ToolOperationHook<unknown> = {
    files: [],
    thumbnails: [],
    downloadUrl: null,
    downloadFilename: "",
    isLoading: false,
    errorMessage: null,
    status: "",
    isGeneratingThumbnails: false,
    progress: null,
    executeOperation: vi.fn(),
    resetResults: vi.fn(),
    clearError: vi.fn(),
    cancelOperation: vi.fn(),
    undoOperation: function (): Promise<void> {
      throw new Error("Function not implemented.");
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseToolOperation.mockReturnValue(mockToolOperationReturn);
  });
  test("should build FormData correctly", () => {
    renderHook(() => useMergeOperation());

    const config = getToolConfig();
    const mockFiles = [
      new File(["content1"], "file1.pdf", { type: "application/pdf" }),
      new File(["content2"], "file2.pdf", { type: "application/pdf" }),
    ];
    const parameters: MergeParameters = {
      removeDigitalSignature: true,
      generateBookmarks: false,
      generateTableOfContentsPage: false,
      interleave: true,
      reverseEvenFiles: true,
    };

    const formData = config.buildFormData(parameters, mockFiles);

    // Verify files are appended
    expect(formData.getAll("fileInput")).toHaveLength(2);
    expect(formData.getAll("fileInput")[0]).toBe(mockFiles[0]);
    expect(formData.getAll("fileInput")[1]).toBe(mockFiles[1]);

    // Verify parameters are appended correctly
    expect(formData.get("sortType")).toBe("orderProvided");
    expect(formData.get("removeCertSign")).toBe("true");
    expect(formData.get("generateBookmarks")).toBe("false");
    expect(formData.get("generateTocPage")).toBe("false");
    expect(formData.get("interleave")).toBe("true");
    expect(formData.get("reverseEvenFiles")).toBe("true");
  });

  test("should return the hook result from useToolOperation", () => {
    const { result } = renderHook(() => useMergeOperation());

    expect(result.current).toBe(mockToolOperationReturn);
  });

  test("should use correct translation keys for error handling", () => {
    renderHook(() => useMergeOperation());

    expect(mockT).toHaveBeenCalledWith(
      "merge.error.failed",
      "An error occurred while merging the PDFs.",
    );
  });

  test("should build FormData with different parameter combinations", () => {
    renderHook(() => useMergeOperation());

    const config = getToolConfig();
    const mockFiles = [
      new File(["test"], "test.pdf", { type: "application/pdf" }),
    ];

    // Test case 1: All options disabled
    const params1: MergeParameters = {
      removeDigitalSignature: false,
      generateBookmarks: false,
      generateTableOfContentsPage: false,
      interleave: false,
      reverseEvenFiles: false,
    };
    const formData1 = config.buildFormData(params1, mockFiles);
    expect(formData1.get("removeCertSign")).toBe("false");
    expect(formData1.get("generateBookmarks")).toBe("false");
    expect(formData1.get("generateTocPage")).toBe("false");
    expect(formData1.get("interleave")).toBe("false");
    expect(formData1.get("reverseEvenFiles")).toBe("false");

    // Test case 2: All options enabled
    const params2: MergeParameters = {
      removeDigitalSignature: true,
      generateBookmarks: true,
      generateTableOfContentsPage: true,
      interleave: true,
      reverseEvenFiles: true,
    };
    const formData2 = config.buildFormData(params2, mockFiles);
    expect(formData2.get("removeCertSign")).toBe("true");
    expect(formData2.get("generateBookmarks")).toBe("true");
    expect(formData2.get("generateTocPage")).toBe("true");
    expect(formData2.get("interleave")).toBe("true");
    expect(formData2.get("reverseEvenFiles")).toBe("true");
  });

  test("should include client file IDs derived from the files", () => {
    renderHook(() => useMergeOperation());

    const config = getToolConfig();
    const mockFiles = [
      new File(["a"], "a.pdf", { type: "application/pdf" }),
      new File(["b"], "b.pdf", { type: "application/pdf" }),
    ];
    const formData = config.buildFormData(
      {
        removeDigitalSignature: false,
        generateBookmarks: false,
        generateTableOfContentsPage: false,
        interleave: false,
        reverseEvenFiles: false,
      },
      mockFiles,
    );

    expect(formData.get("clientFileIds")).toBe(
      JSON.stringify(["a.pdf", "b.pdf"]),
    );
  });
});

describe("merge mappers", () => {
  test("toApiParams renames UI fields to the backend request model", () => {
    expect(
      mergeToApiParams({
        removeDigitalSignature: true,
        generateBookmarks: false,
        generateTableOfContentsPage: false,
        interleave: true,
        reverseEvenFiles: true,
      }),
    ).toEqual({
      sortType: "orderProvided",
      removeCertSign: true,
      generateBookmarks: false,
      generateTocPage: false,
      interleave: true,
      reverseEvenFiles: true,
    });
  });

  test("fromApiParams maps the backend request model back to UI fields", () => {
    expect(
      mergeFromApiParams({
        removeCertSign: false,
        generateBookmarks: true,
        generateTocPage: false,
        interleave: true,
        reverseEvenFiles: true,
      }),
    ).toEqual({
      removeDigitalSignature: false,
      generateBookmarks: true,
      generateTableOfContentsPage: false,
      interleave: true,
      reverseEvenFiles: true,
    });
  });

  test("round-trips backend params", () => {
    const api = mergeToApiParams({
      removeDigitalSignature: true,
      generateBookmarks: true,
      generateTableOfContentsPage: false,
      interleave: true,
      reverseEvenFiles: false,
    });
    const roundTripped = mergeToApiParams({
      removeDigitalSignature: false,
      generateBookmarks: false,
      generateTableOfContentsPage: false,
      interleave: false,
      reverseEvenFiles: false,
      ...mergeFromApiParams(api),
    });

    expect(roundTripped).toEqual(api);
  });
});
