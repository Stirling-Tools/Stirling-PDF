// @vitest-environment jsdom
/**
 * Integration tests for Convert Tool - Tests actual conversion functionality
 *
 * These tests verify the integration between frontend components and backend:
 * 1. useConvertOperation hook makes correct API calls
 * 2. File upload/download flow functions properly
 * 3. Error handling works for various failure scenarios
 * 4. Parameter passing works between frontend and backend
 * 5. FileContext integration works correctly
 */

import React from "react";
import {
  describe,
  test,
  expect,
  vi,
  beforeEach,
  afterEach,
  Mock,
} from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useConvertOperation } from "@editor/hooks/tools/convert/useConvertOperation";
import {
  ConvertParameters,
  defaultParameters,
} from "@editor/hooks/tools/convert/useConvertParameters";
import { useRemovePasswordOperation } from "@editor/hooks/tools/removePassword/useRemovePasswordOperation";
import { useToolOperation } from "@editor/hooks/tools/shared/useToolOperation";
import { adjustContrastOperationConfig } from "@editor/hooks/tools/adjustContrast/useAdjustContrastOperation";
import { defaultParameters as contrastParameters } from "@editor/hooks/tools/adjustContrast/useAdjustContrastParameters";
import {
  FileContextProvider,
  useFileActions,
  useFileState,
} from "@editor/contexts/FileContext";
import { NavigationProvider } from "@editor/contexts/NavigationContext";
import { ToolRegistryProvider } from "@editor/contexts/ToolRegistryProvider";
import { PreferencesProvider } from "@editor/contexts/PreferencesContext";
import { I18nextProvider } from "react-i18next";
import i18n from "@editor/i18n/config";
import { createTestStirlingFile } from "@editor/tests/utils/testFileHelpers";
import { expectConsole } from "@editor/tests/failOnConsole";
import { fileStorage } from "@editor/services/fileStorage";
import * as thumbnailUtils from "@editor/utils/thumbnailUtils";
import {
  StirlingFile,
  createNewStirlingFileStub,
} from "@editor/types/fileContext";
import { MantineProvider } from "@mantine/core";

// Mock our apiClient service
vi.mock("../../services/apiClient", () => ({
  default: {
    post: vi.fn(),
    get: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    interceptors: {
      response: {
        use: vi.fn(),
      },
    },
  },
}));

// Import the mocked apiClient
import apiClient from "@editor/services/apiClient";
import {
  inspectLocalPdfAccess,
  rememberPdfAccess,
} from "@editor/services/pdfAccessService";
import { notifyToolCompleted } from "@editor/services/toolUsageTracker";
const mockedApiClient = vi.mocked(apiClient, { deep: true });
vi.mock("@editor/services/pdfAccessService", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@editor/services/pdfAccessService")
  >()),
  inspectLocalPdfAccess: vi.fn(),
}));

// Usage-recommendation tracking would add its own posts to the apiClient spy.
vi.mock("../../services/toolUsageTracker", () => ({
  notifyToolCompleted: vi.fn(),
}));

// Mock only essential services that are actually called by the tests
vi.mock("../../services/fileStorage", () => ({
  // FileContext subscribes to this to drop files whose bytes are unreadable.
  onRecordUnreadable: () => () => {},
  fileStorage: {
    init: vi.fn().mockResolvedValue(undefined),
    storeFile: vi.fn().mockImplementation((file, thumbnail) => {
      return Promise.resolve({
        id: `mock-id-${file.name}`,
        name: file.name,
        size: file.size,
        type: file.type,
        lastModified: file.lastModified,
        thumbnail: thumbnail,
      });
    }),
    storeStirlingFile: vi.fn().mockResolvedValue(undefined),
    persistVersionedOutputs: vi.fn().mockResolvedValue(undefined),
    getAllFileMetadata: vi.fn().mockResolvedValue([]),
    cleanup: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("../../services/thumbnailGenerationService", () => ({
  thumbnailGenerationService: {
    generateThumbnail: vi
      .fn()
      .mockResolvedValue("data:image/png;base64,fake-thumbnail"),
    cleanup: vi.fn(),
    destroy: vi.fn(),
    forgetFile: vi.fn(),
  },
}));

// Create realistic test files
const createPDFFile = (): StirlingFile => {
  const pdfContent =
    "%PDF-1.4\n1 0 obj\n<<\n/Type /Catalog\n/Pages 2 0 R\n>>\nendobj\ntrailer\n<<\n/Size 2\n/Root 1 0 R\n>>\nstartxref\n0\n%%EOF";
  return createTestStirlingFile("test.pdf", pdfContent, "application/pdf");
};

// Test wrapper component
const TestWrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <MantineProvider>
    <I18nextProvider i18n={i18n}>
      <PreferencesProvider>
        <ToolRegistryProvider>
          <NavigationProvider>
            <FileContextProvider>{children}</FileContextProvider>
          </NavigationProvider>
        </ToolRegistryProvider>
      </PreferencesProvider>
    </I18nextProvider>
  </MantineProvider>
);

describe("Convert Tool Integration Tests", () => {
  test("skips encrypted PDFs before invoking a custom processor without an endpoint", async () => {
    const thumbnail = {
      thumbnail: "data:image/png;base64,fake-thumbnail",
      pageCount: 1,
    };
    vi.spyOn(thumbnailUtils, "generateThumbnailForFile").mockResolvedValue(
      thumbnail.thumbnail,
    );
    vi.spyOn(
      thumbnailUtils,
      "generateThumbnailPairWithMetadata",
    ).mockResolvedValue({
      unrotated: thumbnail,
      rotated: thumbnail,
    });
    const pdf = createPDFFile();
    const locked = createTestStirlingFile(
      "locked.pdf",
      "encrypted",
      "application/pdf",
    );
    rememberPdfAccess(locked, {
      password: "test",
      encrypted: true,
      signed: false,
      ownerAuthenticated: true,
      permissions: -4,
      pageCount: 1,
    });
    const files = [locked, pdf];
    const customProcessor = vi.fn().mockResolvedValue({ files: [pdf] });
    const { result } = renderHook(
      () => ({
        operation: useToolOperation({
          ...adjustContrastOperationConfig,
          customProcessor,
        }),
        context: useFileActions(),
        ...useFileState(),
      }),
      { wrapper: TestWrapper },
    );
    await act(async () => {
      result.current.context.dispatch({
        type: "ADD_FILES",
        payload: {
          stirlingFileStubs: files.map((file) => ({
            ...createNewStirlingFileStub(file, file.fileId),
            processedFile:
              file === locked ? { pages: [], isEncrypted: true } : undefined,
          })),
        },
      });
    });
    expect(
      result.current.operation.getEligibleFiles?.(contrastParameters, files),
    ).toEqual([pdf]);

    await act(async () => {
      await result.current.operation.executeOperation(
        contrastParameters,
        files,
      );
    });
    expect(customProcessor).toHaveBeenCalledExactlyOnceWith(
      contrastParameters,
      [pdf],
    );
    expect(result.current.operation.errorMessage).toBe(null);
    expect(result.current.state.files.byId[locked.fileId].isLeaf).toBe(true);
    expect(result.current.state.ui.errorFileIds).not.toContain(locked.fileId);
    expect(fileStorage.persistVersionedOutputs).toHaveBeenLastCalledWith(
      [pdf.fileId],
      expect.any(Array),
      expect.any(Array),
    );

    await act(async () => {
      await result.current.operation.executeOperation(contrastParameters, [
        locked,
      ]);
    });
    expect(customProcessor).toHaveBeenCalledTimes(1);
    expect(result.current.operation.errorMessage).toBe("noValidFiles");
  });

  test("filters mixed inputs using current params and protection without consuming skipped files", async () => {
    const thumbnail = {
      thumbnail: "data:image/png;base64,fake-thumbnail",
      pageCount: 1,
    };
    vi.spyOn(
      thumbnailUtils,
      "generateThumbnailPairWithMetadata",
    ).mockResolvedValue({ unrotated: thumbnail, rotated: thumbnail });
    vi.spyOn(thumbnailUtils, "generateThumbnailForFile").mockResolvedValue(
      thumbnail.thumbnail,
    );
    mockedApiClient.post.mockResolvedValue({
      data: new Blob(["output"]),
      headers: {},
    });
    const { result } = renderHook(
      () => ({
        convert: useConvertOperation(),
        unlock: useRemovePasswordOperation(),
        context: useFileActions(),
        ...useFileState(),
      }),
      { wrapper: TestWrapper },
    );
    const pdf = createPDFFile();
    const svg = createTestStirlingFile(
      "drawing.svg",
      "<svg/>",
      "image/svg+xml",
    );
    const image = createTestStirlingFile("photo.png", "image", "image/png");
    const locked = createTestStirlingFile(
      "locked.pdf",
      "encrypted",
      "application/pdf",
    );
    rememberPdfAccess(locked, {
      password: "test",
      encrypted: true,
      signed: false,
      ownerAuthenticated: true,
      permissions: -4,
      pageCount: 1,
    });
    const files = [image, locked, pdf, svg];
    await act(async () => {
      result.current.context.dispatch({
        type: "ADD_FILES",
        payload: {
          stirlingFileStubs: files.map((file) => ({
            ...createNewStirlingFileStub(file, file.fileId),
            versionNumber: 2,
            processedFile:
              file === locked ? { pages: [], isEncrypted: true } : undefined,
          })),
        },
      });
    });

    await act(async () => {
      await result.current.convert.executeOperation(
        { ...defaultParameters, fromExtension: "pdf", toExtension: "png" },
        files,
      );
    });
    expect(mockedApiClient.post).toHaveBeenCalledTimes(1);
    expect(mockedApiClient.post.mock.calls[0][0]).toBe(
      "/api/v1/convert/pdf/img",
    );
    expect(
      (mockedApiClient.post.mock.calls[0][1] as FormData).getAll("fileInput"),
    ).toEqual([pdf]);
    expect(fileStorage.persistVersionedOutputs).toHaveBeenLastCalledWith(
      [pdf.fileId],
      expect.any(Array),
      expect.any(Array),
    );
    for (const file of [image, svg, locked]) {
      expect(result.current.state.files.byId[file.fileId].isLeaf).toBe(true);
      expect(result.current.state.ui.errorFileIds).not.toContain(file.fileId);
    }

    await act(async () => {
      await result.current.convert.executeOperation(
        { ...defaultParameters, fromExtension: "svg", toExtension: "pdf" },
        files,
      );
    });
    expect(mockedApiClient.post).toHaveBeenCalledTimes(2);
    expect(mockedApiClient.post.mock.calls[1][0]).toBe(
      "/api/v1/convert/svg/pdf",
    );
    expect(
      (mockedApiClient.post.mock.calls[1][1] as FormData).getAll("fileInput"),
    ).toEqual([svg]);
    expect(fileStorage.persistVersionedOutputs).toHaveBeenLastCalledWith(
      [svg.fileId],
      expect.any(Array),
      expect.any(Array),
    );

    await act(async () => {
      await result.current.convert.executeOperation(
        { ...defaultParameters, fromExtension: "pdf", toExtension: "png" },
        [image, locked],
      );
    });
    expect(mockedApiClient.post).toHaveBeenCalledTimes(2);
    expect(fileStorage.persistVersionedOutputs).toHaveBeenCalledTimes(2);
    expect(result.current.convert.errorMessage).toBe("noValidFiles");

    mockedApiClient.post.mockResolvedValueOnce({
      data: new Blob(["protected output"], { type: "application/pdf" }),
    });
    vi.mocked(inspectLocalPdfAccess).mockResolvedValueOnce({
      password: "",
      encrypted: true,
      ownerAuthenticated: false,
      permissions: -4,
      requiresOpeningPassword: false,
      signed: false,
      pageCount: 1,
    });
    await act(async () => {
      await result.current.unlock.executeOperation({ password: "secret" }, [
        image,
        locked,
      ]);
    });
    expect(mockedApiClient.post).toHaveBeenCalledTimes(3);
    expect(inspectLocalPdfAccess).toHaveBeenCalledOnce();
    expect(mockedApiClient.post.mock.calls[2][0]).toBe(
      "/api/v1/security/remove-password",
    );
    expect(
      (mockedApiClient.post.mock.calls[2][1] as FormData).get("password"),
    ).toBe("secret");
    expect(
      (mockedApiClient.post.mock.calls[2][1] as FormData).get("sourcePassword"),
    ).toBe("test");
    expect(
      (mockedApiClient.post.mock.calls[2][1] as FormData).getAll("fileInput"),
    ).toEqual([locked]);
    expect(result.current.unlock.errorMessage).toBe(null);
    expect(fileStorage.persistVersionedOutputs).toHaveBeenLastCalledWith(
      [locked.fileId],
      expect.any(Array),
      expect.any(Array),
    );
  });

  test("a PDF with no tables is left in place and does not flag the others as failed", async () => {
    const thumbnail = {
      thumbnail: "data:image/png;base64,fake-thumbnail",
      pageCount: 1,
    };
    vi.spyOn(
      thumbnailUtils,
      "generateThumbnailPairWithMetadata",
    ).mockResolvedValue({ unrotated: thumbnail, rotated: thumbnail });
    vi.spyOn(thumbnailUtils, "generateThumbnailForFile").mockResolvedValue(
      thumbnail.thumbnail,
    );
    const table = () => ({
      data: new Blob(["a,b\n1,2\n"], { type: "text/csv" }),
      status: 200,
      headers: { "content-type": "text/csv" },
    });
    mockedApiClient.post
      .mockResolvedValueOnce(table())
      .mockResolvedValueOnce({ data: new Blob([]), status: 204, headers: {} })
      .mockResolvedValueOnce(table());
    const { result } = renderHook(
      () => ({
        convert: useConvertOperation(),
        context: useFileActions(),
        ...useFileState(),
      }),
      { wrapper: TestWrapper },
    );
    const [first, noTables, last] = ["first", "no-tables", "last"].map((name) =>
      createTestStirlingFile(`${name}.pdf`, "%PDF-1.4"),
    );
    const files = [first, noTables, last];
    await act(async () => {
      result.current.context.dispatch({
        type: "ADD_FILES",
        payload: {
          stirlingFileStubs: files.map((file) =>
            createNewStirlingFileStub(file, file.fileId),
          ),
        },
      });
    });

    await act(async () => {
      await result.current.convert.executeOperation(
        { ...defaultParameters, fromExtension: "pdf", toExtension: "csv" },
        files,
      );
    });

    expect(mockedApiClient.post).toHaveBeenCalledTimes(3);
    expect(result.current.convert.errorMessage).toBe(null);
    expect(result.current.convert.files.map((file) => file.size)).toEqual([
      8, 8,
    ]);
    expect(result.current.state.ui.errorFileIds).toEqual([]);
    expect(fileStorage.persistVersionedOutputs).toHaveBeenLastCalledWith(
      [first.fileId, last.fileId],
      expect.any(Array),
      expect.any(Array),
    );
    expect(result.current.state.files.byId[noTables.fileId].isLeaf).toBe(true);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    // Setup default apiClient mock
    mockedApiClient.post = vi.fn() as typeof mockedApiClient.post;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("useConvertOperation Integration", () => {
    test("should make correct API call for PDF to PNG conversion", async () => {
      const mockBlob = new Blob(["fake-image-data"], { type: "image/png" });
      (mockedApiClient.post as Mock).mockResolvedValueOnce({
        data: mockBlob,
        status: 200,
        statusText: "OK",
      });

      const { result } = renderHook(() => useConvertOperation(), {
        wrapper: TestWrapper,
      });

      const testFile = createPDFFile();
      const parameters: ConvertParameters = {
        fromExtension: "pdf",
        toExtension: "png",
        imageOptions: {
          colorType: "color",
          dpi: 300,
          singleOrMultiple: "multiple",
          fitOption: "maintainAspectRatio",
          autoRotate: true,
          combineImages: true,
        },
        isSmartDetection: false,
        smartDetectionType: "none",
        htmlOptions: {
          zoomLevel: 0,
        },
        emailOptions: {
          includeAttachments: false,
          maxAttachmentSizeMB: 0,
          downloadHtml: false,
          includeAllRecipients: false,
        },
        pdfxOptions: {
          outputFormat: "pdfx",
        },
        cbrOptions: {
          optimizeForEbook: false,
        },
        pdfToCbrOptions: {
          dpi: 150,
        },
        pdfToCsvOptions: {
          singleFile: false,
        },
        tableOptions: {
          detection: "BALANCED",
        },
        cbzOptions: {
          optimizeForEbook: false,
        },
        pdfUaOptions: {
          profile: "ua1",
          language: "en-GB",
          overrideLanguage: false,
          title: "",
          embedFonts: true,
          altText: "",
        },
        cbzOutputOptions: {
          dpi: 150,
        },
        pdfToExcelOptions: {
          sheetLayout: "TABLE",
        },
      };

      await act(async () => {
        await result.current.executeOperation(parameters, [testFile]);
      });

      // Verify axios was called with correct parameters
      expect(mockedApiClient.post).toHaveBeenCalledWith(
        "/api/v1/convert/pdf/img",
        expect.any(FormData),
        {
          responseType: "blob",
          endpointName: "pdf-to-img",
        },
      );

      // Verify FormData contains correct parameters
      const formDataCall = (mockedApiClient.post as Mock).mock
        .calls[0][1] as FormData;
      expect(formDataCall.get("imageFormat")).toBe("png");
      expect(formDataCall.get("colorType")).toBe("color");
      expect(formDataCall.get("dpi")).toBe("300");
      expect(formDataCall.get("singleOrMultiple")).toBe("multiple");

      // Verify hook state updates
      expect(result.current.downloadUrl).toBeTruthy();
      expect(result.current.downloadFilename).toBe("test.png");
      expect(result.current.isLoading).toBe(false);
      expect(result.current.errorMessage).toBe(null);

      // The output file must be persisted via fileStorage.persistVersionedOutputs
      // so downstream tools see it in the registry.
      expect(fileStorage.persistVersionedOutputs).toHaveBeenCalled();

      // The tracker must see the real input document and the output that
      // replaced it, so the recorded chain follows the file. Convert is exactly
      // the case that breaks the version chain, so the handover has to be here.
      const completion = vi.mocked(notifyToolCompleted).mock.calls[0][0];
      expect(completion.toolId).toBe("convert");
      expect(completion.inputs.map((input) => input.id)).toEqual([
        testFile.fileId,
      ]);
      expect(completion.outputFileIds).not.toHaveLength(0);
    });

    test("should handle API error responses correctly", async () => {
      const errorMessage = "Invalid file format";
      (mockedApiClient.post as Mock).mockRejectedValueOnce({
        response: {
          status: 400,
          data: errorMessage,
        },
        message: errorMessage,
      });

      const { result } = renderHook(() => useConvertOperation(), {
        wrapper: TestWrapper,
      });

      const testFile = createTestStirlingFile(
        "invalid.pdf",
        "not a pdf",
        "application/pdf",
      );
      const parameters: ConvertParameters = {
        fromExtension: "pdf",
        toExtension: "png",
        imageOptions: {
          colorType: "color",
          dpi: 300,
          singleOrMultiple: "multiple",
          fitOption: "maintainAspectRatio",
          autoRotate: true,
          combineImages: true,
        },
        isSmartDetection: false,
        smartDetectionType: "none",
        htmlOptions: {
          zoomLevel: 0,
        },
        emailOptions: {
          includeAttachments: false,
          maxAttachmentSizeMB: 0,
          downloadHtml: false,
          includeAllRecipients: false,
        },
        pdfxOptions: {
          outputFormat: "pdfx",
        },
        cbrOptions: {
          optimizeForEbook: false,
        },
        pdfToCbrOptions: {
          dpi: 150,
        },
        pdfToCsvOptions: {
          singleFile: false,
        },
        tableOptions: {
          detection: "BALANCED",
        },
        cbzOptions: {
          optimizeForEbook: false,
        },
        pdfUaOptions: {
          profile: "ua1",
          language: "en-GB",
          overrideLanguage: false,
          title: "",
          embedFonts: true,
          altText: "",
        },
        cbzOutputOptions: {
          dpi: 150,
        },
        pdfToExcelOptions: {
          sheetLayout: "TABLE",
        },
      };

      await act(async () => {
        await result.current.executeOperation(parameters, [testFile]);
      });

      // Verify error handling
      expect(result.current.errorMessage).toBe(errorMessage);
      expect(result.current.isLoading).toBe(false);
      expect(result.current.downloadUrl).toBe(null);
    });

    test("should handle network errors gracefully", async () => {
      (mockedApiClient.post as Mock).mockRejectedValueOnce(
        new Error("Network error"),
      );

      const { result } = renderHook(() => useConvertOperation(), {
        wrapper: TestWrapper,
      });

      const testFile = createPDFFile();
      const parameters: ConvertParameters = {
        fromExtension: "pdf",
        toExtension: "png",
        imageOptions: {
          colorType: "color",
          dpi: 300,
          singleOrMultiple: "multiple",
          fitOption: "maintainAspectRatio",
          autoRotate: true,
          combineImages: true,
        },
        isSmartDetection: false,
        smartDetectionType: "none",
        htmlOptions: {
          zoomLevel: 0,
        },
        emailOptions: {
          includeAttachments: false,
          maxAttachmentSizeMB: 0,
          downloadHtml: false,
          includeAllRecipients: false,
        },
        pdfxOptions: {
          outputFormat: "pdfx",
        },
        cbrOptions: {
          optimizeForEbook: false,
        },
        pdfToCbrOptions: {
          dpi: 150,
        },
        pdfToCsvOptions: {
          singleFile: false,
        },
        tableOptions: {
          detection: "BALANCED",
        },
        cbzOptions: {
          optimizeForEbook: false,
        },
        pdfUaOptions: {
          profile: "ua1",
          language: "en-GB",
          overrideLanguage: false,
          title: "",
          embedFonts: true,
          altText: "",
        },
        cbzOutputOptions: {
          dpi: 150,
        },
        pdfToExcelOptions: {
          sheetLayout: "TABLE",
        },
      };

      await act(async () => {
        await result.current.executeOperation(parameters, [testFile]);
      });

      expect(result.current.errorMessage).toBe("Network error");
      expect(result.current.isLoading).toBe(false);
    });
  });

  describe("API and Hook Integration", () => {
    test("should correctly map image conversion parameters to API call", async () => {
      const mockBlob = new Blob(["fake-data"], { type: "image/jpeg" });
      (mockedApiClient.post as Mock).mockResolvedValueOnce({
        data: mockBlob,
        status: 200,
        headers: {
          "content-type": "image/jpeg",
          "content-disposition": 'attachment; filename="test_converted.jpg"',
        },
      });

      const { result } = renderHook(() => useConvertOperation(), {
        wrapper: TestWrapper,
      });

      const testFile = createPDFFile();
      const parameters: ConvertParameters = {
        fromExtension: "pdf",
        toExtension: "jpg",
        imageOptions: {
          colorType: "grayscale",
          dpi: 150,
          singleOrMultiple: "single",
          fitOption: "maintainAspectRatio",
          autoRotate: true,
          combineImages: true,
        },
        isSmartDetection: false,
        smartDetectionType: "none",
        htmlOptions: {
          zoomLevel: 0,
        },
        emailOptions: {
          includeAttachments: false,
          maxAttachmentSizeMB: 0,
          downloadHtml: false,
          includeAllRecipients: false,
        },
        pdfxOptions: {
          outputFormat: "pdfx",
        },
        cbrOptions: {
          optimizeForEbook: false,
        },
        pdfToCbrOptions: {
          dpi: 150,
        },
        pdfToCsvOptions: {
          singleFile: false,
        },
        tableOptions: {
          detection: "BALANCED",
        },
        cbzOptions: {
          optimizeForEbook: false,
        },
        pdfUaOptions: {
          profile: "ua1",
          language: "en-GB",
          overrideLanguage: false,
          title: "",
          embedFonts: true,
          altText: "",
        },
        cbzOutputOptions: {
          dpi: 150,
        },
        pdfToExcelOptions: {
          sheetLayout: "TABLE",
        },
      };

      await act(async () => {
        await result.current.executeOperation(parameters, [testFile]);
      });

      // Verify integration: hook parameters → FormData → axios call → hook state
      const formDataCall = (mockedApiClient.post as Mock).mock
        .calls[0][1] as FormData;
      expect(formDataCall.get("imageFormat")).toBe("jpg");
      expect(formDataCall.get("colorType")).toBe("grayscale");
      expect(formDataCall.get("dpi")).toBe("150");
      expect(formDataCall.get("singleOrMultiple")).toBe("single");

      // Verify complete workflow: API response → hook state → FileContext integration
      expect(result.current.downloadUrl).toBeTruthy();
      expect(result.current.files).toHaveLength(1);
      expect(result.current.files[0].name).toBe("test_converted.jpg");
      expect(result.current.isLoading).toBe(false);
    });

    test("should make correct API call for PDF to CSV conversion with simplified workflow", async () => {
      const mockBlob = new Blob(["fake-csv-data"], { type: "text/csv" });
      (mockedApiClient.post as Mock).mockResolvedValueOnce({
        data: mockBlob,
        status: 200,
        statusText: "OK",
      });

      const { result } = renderHook(() => useConvertOperation(), {
        wrapper: TestWrapper,
      });

      const testFile = createPDFFile();
      const parameters: ConvertParameters = {
        fromExtension: "pdf",
        toExtension: "csv",
        imageOptions: {
          colorType: "color",
          dpi: 300,
          singleOrMultiple: "multiple",
          fitOption: "maintainAspectRatio",
          autoRotate: true,
          combineImages: true,
        },
        isSmartDetection: false,
        smartDetectionType: "none",
        htmlOptions: {
          zoomLevel: 0,
        },
        emailOptions: {
          includeAttachments: false,
          maxAttachmentSizeMB: 0,
          downloadHtml: false,
          includeAllRecipients: false,
        },
        pdfxOptions: {
          outputFormat: "pdfx",
        },
        cbrOptions: {
          optimizeForEbook: false,
        },
        pdfToCbrOptions: {
          dpi: 150,
        },
        pdfToCsvOptions: {
          singleFile: false,
        },
        tableOptions: {
          detection: "BALANCED",
        },
        cbzOptions: {
          optimizeForEbook: false,
        },
        pdfUaOptions: {
          profile: "ua1",
          language: "en-GB",
          overrideLanguage: false,
          title: "",
          embedFonts: true,
          altText: "",
        },
        cbzOutputOptions: {
          dpi: 150,
        },
        pdfToExcelOptions: {
          sheetLayout: "TABLE",
        },
      };

      await act(async () => {
        await result.current.executeOperation(parameters, [testFile]);
      });

      // Verify correct endpoint is called
      expect(mockedApiClient.post).toHaveBeenCalledWith(
        "/api/v1/convert/pdf/csv",
        expect.any(FormData),
        {
          responseType: "blob",
          endpointName: "pdf-to-csv",
        },
      );

      // Verify FormData contains correct parameters for simplified CSV conversion
      const formDataCall = (mockedApiClient.post as Mock).mock
        .calls[0][1] as FormData;
      expect(formDataCall.get("pageNumbers")).toBe("all"); // Always "all" for simplified workflow
      expect(formDataCall.get("singleFile")).toBe("false");
      expect(formDataCall.get("fileInput")).toBe(testFile);

      // Verify hook state updates correctly
      expect(result.current.downloadUrl).toBeTruthy();
      expect(result.current.downloadFilename).toBe("test.csv");
      expect(result.current.isLoading).toBe(false);
      expect(result.current.errorMessage).toBe(null);
    });

    test("should handle complete unsupported conversion workflow", async () => {
      const { result } = renderHook(() => useConvertOperation(), {
        wrapper: TestWrapper,
      });

      const testFile = createPDFFile();
      const parameters: ConvertParameters = {
        fromExtension: "pdf",
        toExtension: "unsupported",
        imageOptions: {
          colorType: "color",
          dpi: 300,
          singleOrMultiple: "multiple",
          fitOption: "maintainAspectRatio",
          autoRotate: true,
          combineImages: true,
        },
        isSmartDetection: false,
        smartDetectionType: "none",
        htmlOptions: {
          zoomLevel: 0,
        },
        emailOptions: {
          includeAttachments: false,
          maxAttachmentSizeMB: 0,
          downloadHtml: false,
          includeAllRecipients: false,
        },
        pdfxOptions: {
          outputFormat: "pdfx",
        },
        cbrOptions: {
          optimizeForEbook: false,
        },
        pdfToCbrOptions: {
          dpi: 150,
        },
        pdfToCsvOptions: {
          singleFile: false,
        },
        tableOptions: {
          detection: "BALANCED",
        },
        cbzOptions: {
          optimizeForEbook: false,
        },
        pdfUaOptions: {
          profile: "ua1",
          language: "en-GB",
          overrideLanguage: false,
          title: "",
          embedFonts: true,
          altText: "",
        },
        cbzOutputOptions: {
          dpi: 150,
        },
        pdfToExcelOptions: {
          sheetLayout: "TABLE",
        },
      };

      await act(async () => {
        await result.current.executeOperation(parameters, [testFile]);
      });

      // Verify integration: utils validation prevents the conversion call, hook shows
      // error. Failure reporting posts separately and is not a conversion request.
      const conversionCalls = vi
        .mocked(mockedApiClient.post)
        .mock.calls.filter(
          ([url]) => !String(url).includes("/file-run-events/"),
        );
      expect(conversionCalls).toHaveLength(0);
      expect(result.current.errorMessage).toContain(
        "Unsupported conversion format",
      );
      expect(result.current.isLoading).toBe(false);
      expect(result.current.downloadUrl).toBe(null);
    });
  });

  describe("File Upload Integration", () => {
    test("should handle multiple file uploads correctly", async () => {
      // Test mocks only one apiClient.post response; the second file hits an
      // undefined response and production warns about the conversion failure.
      expectConsole.warn(/Failed to convert file test2\.pdf/);
      const mockBlob = new Blob(["zip-content"], { type: "application/zip" });
      (mockedApiClient.post as Mock).mockResolvedValueOnce({ data: mockBlob });

      const { result } = renderHook(() => useConvertOperation(), {
        wrapper: TestWrapper,
      });
      const files = [
        createPDFFile(),
        createTestStirlingFile("test2.pdf", "%PDF-1.4...", "application/pdf"),
      ];
      const parameters: ConvertParameters = {
        fromExtension: "pdf",
        toExtension: "png",
        imageOptions: {
          colorType: "color",
          dpi: 300,
          singleOrMultiple: "multiple",
          fitOption: "maintainAspectRatio",
          autoRotate: true,
          combineImages: true,
        },
        isSmartDetection: false,
        smartDetectionType: "none",
        htmlOptions: {
          zoomLevel: 0,
        },
        emailOptions: {
          includeAttachments: false,
          maxAttachmentSizeMB: 0,
          downloadHtml: false,
          includeAllRecipients: false,
        },
        pdfxOptions: {
          outputFormat: "pdfx",
        },
        cbrOptions: {
          optimizeForEbook: false,
        },
        pdfToCbrOptions: {
          dpi: 150,
        },
        pdfToCsvOptions: {
          singleFile: false,
        },
        tableOptions: {
          detection: "BALANCED",
        },
        cbzOptions: {
          optimizeForEbook: false,
        },
        pdfUaOptions: {
          profile: "ua1",
          language: "en-GB",
          overrideLanguage: false,
          title: "",
          embedFonts: true,
          altText: "",
        },
        cbzOutputOptions: {
          dpi: 150,
        },
        pdfToExcelOptions: {
          sheetLayout: "TABLE",
        },
      };

      await act(async () => {
        await result.current.executeOperation(parameters, files);
      });

      // Verify both files were uploaded
      const calls = (mockedApiClient.post as Mock).mock.calls;

      for (let i = 0; i < calls.length; i++) {
        const formData = calls[i][1] as FormData;
        const fileInputs = formData.getAll("fileInput");
        expect(fileInputs).toHaveLength(1);
        expect(fileInputs[0]).toBeInstanceOf(File);
        expect((fileInputs[0] as File).name).toBe(files[i].name);
      }
    });

    test("should handle no files selected", async () => {
      const { result } = renderHook(() => useConvertOperation(), {
        wrapper: TestWrapper,
      });

      const parameters: ConvertParameters = {
        fromExtension: "pdf",
        toExtension: "png",
        imageOptions: {
          colorType: "color",
          dpi: 300,
          singleOrMultiple: "multiple",
          fitOption: "maintainAspectRatio",
          autoRotate: true,
          combineImages: true,
        },
        isSmartDetection: false,
        smartDetectionType: "none",
        htmlOptions: {
          zoomLevel: 0,
        },
        emailOptions: {
          includeAttachments: false,
          maxAttachmentSizeMB: 0,
          downloadHtml: false,
          includeAllRecipients: false,
        },
        pdfxOptions: {
          outputFormat: "pdfx",
        },
        cbrOptions: {
          optimizeForEbook: false,
        },
        pdfToCbrOptions: {
          dpi: 150,
        },
        pdfToCsvOptions: {
          singleFile: false,
        },
        tableOptions: {
          detection: "BALANCED",
        },
        cbzOptions: {
          optimizeForEbook: false,
        },
        pdfUaOptions: {
          profile: "ua1",
          language: "en-GB",
          overrideLanguage: false,
          title: "",
          embedFonts: true,
          altText: "",
        },
        cbzOutputOptions: {
          dpi: 150,
        },
        pdfToExcelOptions: {
          sheetLayout: "TABLE",
        },
      };

      await act(async () => {
        await result.current.executeOperation(parameters, []);
      });

      expect(mockedApiClient.post).not.toHaveBeenCalled();
      expect(result.current.errorMessage).toContain("noFileSelected");
    });
  });

  describe("Error Boundary Integration", () => {
    test("should handle corrupted file gracefully", async () => {
      (mockedApiClient.post as Mock).mockRejectedValueOnce({
        response: {
          status: 422,
          data: "Processing failed",
        },
      });

      const { result } = renderHook(() => useConvertOperation(), {
        wrapper: TestWrapper,
      });

      const corruptedFile = createTestStirlingFile(
        "corrupted.pdf",
        "not-a-pdf",
        "application/pdf",
      );
      const parameters: ConvertParameters = {
        fromExtension: "pdf",
        toExtension: "png",
        imageOptions: {
          colorType: "color",
          dpi: 300,
          singleOrMultiple: "multiple",
          fitOption: "maintainAspectRatio",
          autoRotate: true,
          combineImages: true,
        },
        isSmartDetection: false,
        smartDetectionType: "none",
        htmlOptions: {
          zoomLevel: 0,
        },
        emailOptions: {
          includeAttachments: false,
          maxAttachmentSizeMB: 0,
          downloadHtml: false,
          includeAllRecipients: false,
        },
        pdfxOptions: {
          outputFormat: "pdfx",
        },
        cbrOptions: {
          optimizeForEbook: false,
        },
        pdfToCbrOptions: {
          dpi: 150,
        },
        pdfToCsvOptions: {
          singleFile: false,
        },
        tableOptions: {
          detection: "BALANCED",
        },
        cbzOptions: {
          optimizeForEbook: false,
        },
        pdfUaOptions: {
          profile: "ua1",
          language: "en-GB",
          overrideLanguage: false,
          title: "",
          embedFonts: true,
          altText: "",
        },
        cbzOutputOptions: {
          dpi: 150,
        },
        pdfToExcelOptions: {
          sheetLayout: "TABLE",
        },
      };

      await act(async () => {
        await result.current.executeOperation(parameters, [corruptedFile]);
      });

      expect(result.current.errorMessage).toBe("Processing failed");
      expect(result.current.isLoading).toBe(false);
    });

    test("should handle backend service unavailable", async () => {
      (mockedApiClient.post as Mock).mockRejectedValueOnce({
        response: {
          status: 503,
          data: "Service unavailable",
        },
      });

      const { result } = renderHook(() => useConvertOperation(), {
        wrapper: TestWrapper,
      });

      const testFile = createPDFFile();
      const parameters: ConvertParameters = {
        fromExtension: "pdf",
        toExtension: "png",
        imageOptions: {
          colorType: "color",
          dpi: 300,
          singleOrMultiple: "multiple",
          fitOption: "maintainAspectRatio",
          autoRotate: true,
          combineImages: true,
        },
        isSmartDetection: false,
        smartDetectionType: "none",
        htmlOptions: {
          zoomLevel: 0,
        },
        emailOptions: {
          includeAttachments: false,
          maxAttachmentSizeMB: 0,
          downloadHtml: false,
          includeAllRecipients: false,
        },
        pdfxOptions: {
          outputFormat: "pdfx",
        },
        cbrOptions: {
          optimizeForEbook: false,
        },
        pdfToCbrOptions: {
          dpi: 150,
        },
        pdfToCsvOptions: {
          singleFile: false,
        },
        tableOptions: {
          detection: "BALANCED",
        },
        cbzOptions: {
          optimizeForEbook: false,
        },
        pdfUaOptions: {
          profile: "ua1",
          language: "en-GB",
          overrideLanguage: false,
          title: "",
          embedFonts: true,
          altText: "",
        },
        cbzOutputOptions: {
          dpi: 150,
        },
        pdfToExcelOptions: {
          sheetLayout: "TABLE",
        },
      };

      await act(async () => {
        await result.current.executeOperation(parameters, [testFile]);
      });

      expect(result.current.errorMessage).toBe("Service unavailable");
      expect(result.current.isLoading).toBe(false);
    });
  });

  describe("FileContext Integration", () => {
    test("should record operation in FileContext", async () => {
      const mockBlob = new Blob(["fake-data"], { type: "image/png" });
      (mockedApiClient.post as Mock).mockResolvedValueOnce({
        data: mockBlob,
        status: 200,
        headers: {
          "content-type": "image/png",
          "content-disposition": 'attachment; filename="test_converted.png"',
        },
      });

      const { result } = renderHook(() => useConvertOperation(), {
        wrapper: TestWrapper,
      });

      const testFile = createPDFFile();
      const parameters: ConvertParameters = {
        fromExtension: "pdf",
        toExtension: "png",
        imageOptions: {
          colorType: "color",
          dpi: 300,
          singleOrMultiple: "multiple",
          fitOption: "maintainAspectRatio",
          autoRotate: true,
          combineImages: true,
        },
        isSmartDetection: false,
        smartDetectionType: "none",
        htmlOptions: {
          zoomLevel: 0,
        },
        emailOptions: {
          includeAttachments: false,
          maxAttachmentSizeMB: 0,
          downloadHtml: false,
          includeAllRecipients: false,
        },
        pdfxOptions: {
          outputFormat: "pdfx",
        },
        cbrOptions: {
          optimizeForEbook: false,
        },
        pdfToCbrOptions: {
          dpi: 150,
        },
        pdfToCsvOptions: {
          singleFile: false,
        },
        tableOptions: {
          detection: "BALANCED",
        },
        cbzOptions: {
          optimizeForEbook: false,
        },
        pdfUaOptions: {
          profile: "ua1",
          language: "en-GB",
          overrideLanguage: false,
          title: "",
          embedFonts: true,
          altText: "",
        },
        cbzOutputOptions: {
          dpi: 150,
        },
        pdfToExcelOptions: {
          sheetLayout: "TABLE",
        },
      };

      await act(async () => {
        await result.current.executeOperation(parameters, [testFile]);
      });

      // Verify operation was successful and files were processed
      expect(result.current.files).toHaveLength(1);
      expect(result.current.files[0].name).toBe("test_converted.png");
      expect(result.current.downloadUrl).toBeTruthy();
    });

    test("should clean up blob URLs on reset", async () => {
      const mockBlob = new Blob(["fake-data"], { type: "image/png" });
      (mockedApiClient.post as Mock).mockResolvedValueOnce({
        data: mockBlob,
        status: 200,
        headers: {
          "content-type": "image/png",
          "content-disposition": 'attachment; filename="test_converted.png"',
        },
      });

      const { result } = renderHook(() => useConvertOperation(), {
        wrapper: TestWrapper,
      });

      const testFile = createPDFFile();
      const parameters: ConvertParameters = {
        fromExtension: "pdf",
        toExtension: "png",
        imageOptions: {
          colorType: "color",
          dpi: 300,
          singleOrMultiple: "multiple",
          fitOption: "maintainAspectRatio",
          autoRotate: true,
          combineImages: true,
        },
        isSmartDetection: false,
        smartDetectionType: "none",
        htmlOptions: {
          zoomLevel: 0,
        },
        emailOptions: {
          includeAttachments: false,
          maxAttachmentSizeMB: 0,
          downloadHtml: false,
          includeAllRecipients: false,
        },
        pdfxOptions: {
          outputFormat: "pdfx",
        },
        cbrOptions: {
          optimizeForEbook: false,
        },
        pdfToCbrOptions: {
          dpi: 150,
        },
        pdfToCsvOptions: {
          singleFile: false,
        },
        tableOptions: {
          detection: "BALANCED",
        },
        cbzOptions: {
          optimizeForEbook: false,
        },
        pdfUaOptions: {
          profile: "ua1",
          language: "en-GB",
          overrideLanguage: false,
          title: "",
          embedFonts: true,
          altText: "",
        },
        cbzOutputOptions: {
          dpi: 150,
        },
        pdfToExcelOptions: {
          sheetLayout: "TABLE",
        },
      };

      await act(async () => {
        await result.current.executeOperation(parameters, [testFile]);
      });

      expect(result.current.downloadUrl).toBeTruthy();

      act(() => {
        result.current.resetResults();
      });

      expect(result.current.downloadUrl).toBe(null);
      expect(result.current.files).toHaveLength(0);
      expect(result.current.errorMessage).toBe(null);
    });
  });
});

/**
 * Additional Integration Tests That Require Real Backend
 *
 * These tests would require a running backend server and are better suited
 * for E2E testing with tools like Playwright or Cypress:
 *
 * 1. **Real File Conversion Tests**
 *    - Upload actual PDF files and verify conversion quality
 *    - Test image format outputs are valid and viewable
 *    - Test CSV/TXT outputs contain expected content
 *    - Test file size limits and memory constraints
 *
 * 2. **Performance Integration Tests**
 *    - Test conversion time for various file sizes
 *    - Test memory usage during large file conversions
 *    - Test concurrent conversion requests
 *    - Test timeout handling for long-running conversions
 *
 * 3. **Authentication Integration**
 *    - Test conversions with and without authentication
 *    - Test rate limiting and user quotas
 *    - Test permission-based endpoint access
 *
 * 4. **File Preview Integration**
 *    - Test that converted files integrate correctly with viewer
 *    - Test thumbnail generation for converted files
 *    - Test file download functionality
 *    - Test FileContext persistence across tool switches
 *
 * 5. **Endpoint Availability Tests**
 *    - Test real endpoint availability checking
 *    - Test graceful degradation when endpoints are disabled
 *    - Test dynamic endpoint configuration updates
 */
