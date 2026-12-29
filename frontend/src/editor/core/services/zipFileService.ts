import type JSZipClass from "jszip";
import type { JSZipObject } from "jszip";
import {
  StirlingFileStub,
  createStirlingFile,
} from "@editor/types/fileContext";
import { generateThumbnailForFile } from "@editor/utils/thumbnailUtils";
import { fileStorage } from "@editor/services/fileStorage";
import { splitFileName } from "@editor/utils/fileUtils";

// Undocumented interface in JSZip for JSZipObject._data
interface CompressedObject {
  compressedSize: number;
  uncompressedSize: number;
  crc32: number;
  compression: object;
  compressedContent: string | ArrayBuffer | Uint8Array | Buffer;
}

const getData = (zipEntry: JSZipObject): CompressedObject | undefined => {
  return (zipEntry as JSZipObject & { _data: CompressedObject })._data;
};

// JSZip is ~140 KB and only needed when the user opens a zip.
let jsZipPromise: Promise<typeof JSZipClass> | null = null;

function loadJSZip(): Promise<typeof JSZipClass> {
  jsZipPromise ??= import("jszip")
    .then((mod) => mod.default)
    .catch((cause) => {
      // Reset so a later caller can retry a failed load.
      jsZipPromise = null;
      throw cause;
    });
  return jsZipPromise;
}

/** Results can share a name, and a second zip entry with it would replace the first. */
function uniqueEntryName(name: string, usedNames: Set<string>): string {
  const [base, extension] = splitFileName(name);
  let candidate = name;
  for (let n = 1; usedNames.has(candidate); n++) {
    candidate = `${base} (${n})${extension}`;
  }
  usedNames.add(candidate);
  return candidate;
}

export interface ZipExtractionResult {
  success: boolean;
  extractedFiles: File[];
  errors: string[];
  totalFiles: number;
  extractedCount: number;
}

export interface ZipValidationResult {
  isValid: boolean;
  fileCount: number;
  totalSizeBytes: number;
  containsPDFs: boolean;
  containsFiles: boolean;
  errors: string[];
}

export interface ZipExtractionProgress {
  currentFile: string;
  extractedCount: number;
  totalFiles: number;
  progress: number;
}

export class ZipFileService {
  private readonly maxFileSize = 100 * 1024 * 1024; // 100MB per file
  private readonly maxTotalSize = 500 * 1024 * 1024; // 500MB total extraction limit

  // Warn user when extracting ZIP with more than this many files
  public static readonly ZIP_WARNING_THRESHOLD = 20;

  // ZIP file validation constants
  private static readonly VALID_ZIP_EXTENSIONS = [".zip"];

  private static readonly PRECOMPRESSED_ZIP_EXTENSIONS = new Set([
    ".pdf",
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".zip",
    ".gz",
    ".bz2",
    ".xz",
    ".7z",
    ".mp4",
    ".mp3",
    ".cbz",
    ".cbr",
    ".woff",
    ".woff2",
  ]);

  private static isPrecompressedEntry(name: string): boolean {
    const dot = name.lastIndexOf(".");
    return (
      dot >= 0 &&
      ZipFileService.PRECOMPRESSED_ZIP_EXTENSIONS.has(
        name.slice(dot).toLowerCase(),
      )
    );
  }

  /**
   * ZIP is a container format, not a promise that the file is an archive.
   * DOCX, ODT, EPUB and CBZ are ZIPs internally too, and extracting their
   * parts would hand the user XML fragments instead of a document. Only a
   * `.zip` name is something the archive extractor should open.
   */
  private static isZipArchiveName(name: string | undefined): boolean {
    return (
      typeof name === "string" &&
      ZipFileService.VALID_ZIP_EXTENSIONS.some((ext) =>
        name.toLowerCase().endsWith(ext),
      )
    );
  }

  /**
   * Validate a ZIP file without extracting it
   */
  async validateZipFile(file: File): Promise<ZipValidationResult> {
    const result: ZipValidationResult = {
      isValid: false,
      fileCount: 0,
      totalSizeBytes: 0,
      containsPDFs: false,
      containsFiles: false,
      errors: [],
    };

    try {
      // Check file size
      if (file.size > this.maxTotalSize) {
        result.errors.push(
          `ZIP file too large: ${this.formatFileSize(file.size)} (max: ${this.formatFileSize(this.maxTotalSize)})`,
        );
        return result;
      }

      // Check file type
      if (!this.isZipFile(file)) {
        result.errors.push("File is not a valid ZIP archive");
        return result;
      }

      // Load and validate ZIP contents
      const JSZip = await loadJSZip();
      const zip = new JSZip();
      const zipContents = await zip.loadAsync(
        JSZip.support.blob ? file : await file.arrayBuffer(),
      );

      let totalSize = 0;
      let fileCount = 0;
      let containsPDFs = false;

      // Analyze ZIP contents
      for (const [filename, zipEntry] of Object.entries(zipContents.files)) {
        if (zipEntry.dir) {
          continue; // Skip directories
        }

        fileCount++;
        const uncompressedSize = getData(zipEntry)?.uncompressedSize || 0;
        totalSize += uncompressedSize;

        // Check if file is a PDF
        if (this.isPdfFile(filename)) {
          containsPDFs = true;
        }

        // Check individual file size
        if (uncompressedSize > this.maxFileSize) {
          result.errors.push(
            `File "${filename}" too large: ${this.formatFileSize(uncompressedSize)} (max: ${this.formatFileSize(this.maxFileSize)})`,
          );
        }
      }

      // Check total uncompressed size
      if (totalSize > this.maxTotalSize) {
        result.errors.push(
          `Total uncompressed size too large: ${this.formatFileSize(totalSize)} (max: ${this.formatFileSize(this.maxTotalSize)})`,
        );
      }

      result.fileCount = fileCount;
      result.totalSizeBytes = totalSize;
      result.containsPDFs = containsPDFs;
      result.containsFiles = fileCount > 0;

      // ZIP is valid if it has files and no size errors
      result.isValid = result.errors.length === 0 && result.containsFiles;

      if (!result.containsFiles) {
        result.errors.push("ZIP file does not contain any files");
      }

      return result;
    } catch (error) {
      result.errors.push(
        `Failed to validate ZIP file: ${error instanceof Error ? error.message : "Unknown error"}`,
      );
      return result;
    }
  }

  /**
   * Create a ZIP file from an array of files. Already-compressed formats are stored without
   * redundant main-thread DEFLATE work; compressible formats deflate at level 1.
   */
  async createZipFromFiles(
    files: File[],
    zipFilename: string,
  ): Promise<{ zipFile: File; size: number }> {
    try {
      const JSZip = await loadJSZip();
      const zip = new JSZip();

      const usedNames = new Set<string>();
      for (const file of files) {
        const entryName = uniqueEntryName(file.name, usedNames);
        const precompressed = ZipFileService.isPrecompressedEntry(entryName);
        const content = await file.arrayBuffer();
        zip.file(
          entryName,
          content,
          precompressed
            ? { compression: "STORE" }
            : { compression: "DEFLATE", compressionOptions: { level: 1 } },
        );
      }

      const zipBlob = await zip.generateAsync({
        type: "blob",
      });

      const zipFile = new File([zipBlob], zipFilename, {
        type: "application/zip",
        lastModified: Date.now(),
      });

      return { zipFile, size: zipFile.size };
    } catch (error) {
      throw new Error(
        `Failed to create ZIP file: ${error instanceof Error ? error.message : "Unknown error"}`,
        {
          cause: error,
        },
      );
    }
  }

  /**
   * Extract PDF files from a ZIP archive
   */
  async extractPdfFiles(
    file: File,
    onProgress?: (progress: ZipExtractionProgress) => void,
  ): Promise<ZipExtractionResult> {
    const result: ZipExtractionResult = {
      success: false,
      extractedFiles: [],
      errors: [],
      totalFiles: 0,
      extractedCount: 0,
    };

    try {
      // Validate ZIP file first
      const validation = await this.validateZipFile(file);
      if (!validation.isValid) {
        result.errors = validation.errors;
        return result;
      }

      // Load ZIP contents
      const zipContents = await this.loadZip(file);

      // Get all PDF files
      const pdfFiles = Object.entries(zipContents.files).filter(
        ([filename, zipEntry]) => !zipEntry.dir && this.isPdfFile(filename),
      );

      result.totalFiles = pdfFiles.length;

      // Extract each PDF file
      for (let i = 0; i < pdfFiles.length; i++) {
        const [filename, zipEntry] = pdfFiles[i];

        try {
          // Report progress
          if (onProgress) {
            onProgress({
              currentFile: filename,
              extractedCount: i,
              totalFiles: pdfFiles.length,
              progress: (i / pdfFiles.length) * 100,
            });
          }

          // Extract file content
          const content = await zipEntry.async("uint8array");

          // Create File object
          const extractedFile = new File(
            [content as Uint8Array<ArrayBuffer>],
            this.sanitizeFilename(filename),
            {
              type: "application/pdf",
              lastModified: zipEntry.date?.getTime() || Date.now(),
            },
          );

          // Validate extracted PDF
          if (await this.isValidPdfFile(extractedFile)) {
            result.extractedFiles.push(extractedFile);
            result.extractedCount++;
          } else {
            result.errors.push(`File "${filename}" is not a valid PDF`);
          }
        } catch (error) {
          result.errors.push(
            `Failed to extract "${filename}": ${error instanceof Error ? error.message : "Unknown error"}`,
          );
        }
      }

      // Final progress report
      if (onProgress) {
        onProgress({
          currentFile: "",
          extractedCount: result.extractedCount,
          totalFiles: result.totalFiles,
          progress: 100,
        });
      }

      result.success = result.extractedCount > 0;
      return result;
    } catch (error) {
      result.errors.push(
        `Failed to extract ZIP file: ${error instanceof Error ? error.message : "Unknown error"}`,
      );
      return result;
    }
  }

  /**
   * Check whether a file is an extractable `.zip` archive. MIME type alone is
   * not enough: browsers report ZIP-based documents as `application/zip` or
   * `application/octet-stream`, which would wrongly offer to extract them.
   */
  public isZipFile(file: File): boolean {
    return ZipFileService.isZipArchiveName(file.name);
  }

  /** Stub variant of {@link isZipFile}, for UI checks without loading the bytes. */
  public isZipFileStub(stub: StirlingFileStub): boolean {
    return ZipFileService.isZipArchiveName(stub.name);
  }

  // Signature-first ZIP detection for HTTP response bodies. Content-Type alone
  // is unreliable: proxies and some backends ship merged PDFs as
  // "application/pdf;charset=UTF-8" or "application/octet-stream", which an
  // exact-equality check would misroute into ZIP extraction.
  public async isZipResponse(
    blob: Blob,
    contentTypeHint?: string,
  ): Promise<boolean> {
    try {
      const sig = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
      if (
        sig[0] === 0x50 &&
        sig[1] === 0x4b &&
        (sig[2] === 0x03 || sig[2] === 0x05 || sig[2] === 0x07)
      ) {
        return true;
      }
      if (
        sig[0] === 0x25 &&
        sig[1] === 0x50 &&
        sig[2] === 0x44 &&
        sig[3] === 0x46
      ) {
        return false;
      }
    } catch {
      // Unreadable blob - fall back to Content-Type.
    }
    return (contentTypeHint || blob.type || "").toLowerCase().includes("zip");
  }

  /**
   * Check if a filename indicates a PDF file
   */
  private isPdfFile(filename: string): boolean {
    return filename.toLowerCase().endsWith(".pdf");
  }

  /**
   * Check if a filename indicates an HTML file
   */
  private isHtmlFile(filename: string): boolean {
    const lowerName = filename.toLowerCase();
    return (
      lowerName.endsWith(".html") ||
      lowerName.endsWith(".htm") ||
      lowerName.endsWith(".xhtml")
    );
  }

  /**
   * Check if a ZIP file contains HTML files
   * Used to determine if the ZIP should be kept intact (HTML) or extracted (other files)
   */
  async containsHtmlFiles(file: Blob | File): Promise<boolean> {
    try {
      const JSZip = await loadJSZip();
      const zip = new JSZip();
      const zipContents = await zip.loadAsync(
        JSZip.support.blob ? file : await file.arrayBuffer(),
      );

      // Check if any file is an HTML file
      for (const [filename, zipEntry] of Object.entries(zipContents.files)) {
        if (!zipEntry.dir && this.isHtmlFile(filename)) {
          return true;
        }
      }

      return false;
    } catch (error) {
      console.error("Error checking for HTML files:", error);
      return false;
    }
  }

  /**
   * Validate that a file is actually a PDF by checking its header
   */
  private async isValidPdfFile(file: File): Promise<boolean> {
    try {
      // Read first few bytes to check PDF header
      const buffer = await file.slice(0, 8).arrayBuffer();
      const bytes = new Uint8Array(buffer);

      // Check for PDF header: %PDF-
      return (
        bytes[0] === 0x25 && // %
        bytes[1] === 0x50 && // P
        bytes[2] === 0x44 && // D
        bytes[3] === 0x46 && // F
        bytes[4] === 0x2d
      ); // -
    } catch {
      return false;
    }
  }

  /**
   * Sanitize filename for safe use
   */
  private sanitizeFilename(filename: string): string {
    // Remove directory path and get just the filename
    const basename = filename.split("/").pop() || filename;

    // Remove or replace unsafe characters
    return basename
      .replace(/[<>:"/\\|?*]/g, "_") // Replace unsafe chars with underscore
      .replace(/\s+/g, "_") // Replace spaces with underscores
      .replace(/_{2,}/g, "_") // Replace multiple underscores with single
      .replace(/^_|_$/g, ""); // Remove leading/trailing underscores
  }

  /**
   * Format file size for display
   */
  private formatFileSize(bytes: number): string {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
  }

  /**
   * Determine if a ZIP file should be extracted based on user preferences
   * Returns both the extraction decision and file count to avoid redundant ZIP parsing
   *
   * @param zipBlob - The ZIP file to check
   * @param autoUnzip - User preference for auto-unzipping
   * @param autoUnzipFileLimit - Maximum number of files to auto-extract
   * @param skipAutoUnzip - Bypass preference check (for automation)
   * @returns Object with shouldExtract flag and fileCount
   */
  async shouldUnzip(
    zipBlob: Blob | File,
    autoUnzip: boolean,
    autoUnzipFileLimit: number,
    skipAutoUnzip: boolean = false,
  ): Promise<{ shouldExtract: boolean; fileCount: number }> {
    try {
      // Automation always extracts - but still need to count files for warning
      if (skipAutoUnzip) {
        const zipContents = await this.loadZip(zipBlob);
        let fileCount = 0;
        for (const key in zipContents.files) {
          if (!zipContents.files[key].dir) fileCount++;
        }
        return { shouldExtract: true, fileCount };
      }

      // Check if auto-unzip is enabled
      if (!autoUnzip) {
        return { shouldExtract: false, fileCount: 0 };
      }

      // Load ZIP and count files (single parse)
      const zipContents = await this.loadZip(zipBlob);

      // Count non-directory entries
      let fileCount = 0;
      for (const key in zipContents.files) {
        if (!zipContents.files[key].dir) fileCount++;
      }

      // Only extract if within limit
      return {
        shouldExtract: fileCount <= autoUnzipFileLimit,
        fileCount,
      };
    } catch (error) {
      console.error("Error checking shouldUnzip:", error);
      // On error, default to not extracting (safer)
      return { shouldExtract: false, fileCount: 0 };
    }
  }
  /**
   * Extract files from ZIP in a single archive parse: keeps HTML archives zipped, respects
   * auto-unzip preferences and limits, and prompts on large archives when a callback is provided.
   */
  async extractWithPreferences(
    zipBlob: Blob,
    options: {
      autoUnzip: boolean;
      autoUnzipFileLimit: number;
      skipAutoUnzip?: boolean;
      confirmLargeExtraction?: (
        fileCount: number,
        fileName: string,
      ) => Promise<boolean>;
    },
  ): Promise<File[]> {
    const zipFile =
      zipBlob instanceof File
        ? zipBlob
        : new File([zipBlob], "result.zip", { type: "application/zip" });

    try {
      if (!options.skipAutoUnzip && !options.autoUnzip) {
        return [zipFile];
      }

      const zipContents = await this.loadZip(zipBlob);

      const entries = Object.entries(zipContents.files).filter(
        ([, zipEntry]) => !zipEntry.dir,
      );

      if (entries.some(([filename]) => this.isHtmlFile(filename))) {
        return [zipFile];
      }

      const fileCount = entries.length;
      if (!options.skipAutoUnzip && fileCount > options.autoUnzipFileLimit) {
        return [zipFile];
      }

      if (
        fileCount > ZipFileService.ZIP_WARNING_THRESHOLD &&
        options.confirmLargeExtraction
      ) {
        const userConfirmed = await options.confirmLargeExtraction(
          fileCount,
          zipFile.name,
        );
        if (!userConfirmed) {
          return [zipFile];
        }
      }

      const extractionResult = await this.extractEntries(entries);
      return extractionResult.success
        ? extractionResult.extractedFiles
        : [zipFile];
    } catch (error) {
      console.error("Error in extractWithPreferences:", error);
      return [zipFile];
    }
  }

  /**
   * Extract all files from a ZIP archive (not limited to PDFs)
   */
  async extractAllFiles(
    file: File | Blob,
    onProgress?: (progress: ZipExtractionProgress) => void,
  ): Promise<ZipExtractionResult> {
    try {
      const zipContents = await this.loadZip(file);

      const allFiles = Object.entries(zipContents.files).filter(
        ([, zipEntry]) => !zipEntry.dir,
      );

      return await this.extractEntries(allFiles, onProgress);
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "Unknown error";
      return {
        success: false,
        extractedFiles: [],
        errors: [`Failed to process ZIP file: ${errorMessage}`],
        totalFiles: 0,
        extractedCount: 0,
      };
    }
  }

  // JSZip's Blob reader requires FileReader, which is absent in non-DOM runtimes (Workers, Node)
  // even when global Blob exists and JSZip.support.blob is true.
  private async loadZip(input: Blob | File): Promise<JSZipClass> {
    const JSZip = await loadJSZip();
    const zip = new JSZip();
    return zip.loadAsync(
      JSZip.support.blob && typeof FileReader !== "undefined"
        ? input
        : await input.arrayBuffer(),
    );
  }

  private async extractEntries(
    allFiles: Array<[string, JSZipObject]>,
    onProgress?: (progress: ZipExtractionProgress) => void,
  ): Promise<ZipExtractionResult> {
    const result: ZipExtractionResult = {
      success: false,
      extractedFiles: [],
      errors: [],
      totalFiles: allFiles.length,
      extractedCount: 0,
    };

    for (let i = 0; i < allFiles.length; i++) {
      const [filename, zipEntry] = allFiles[i];

      try {
        if (onProgress) {
          onProgress({
            currentFile: filename,
            extractedCount: i,
            totalFiles: allFiles.length,
            progress: (i / allFiles.length) * 100,
          });
        }

        const content = (await zipEntry.async(
          "uint8array",
        )) as Uint8Array<ArrayBuffer>;
        const mimeType = this.getMimeTypeFromExtension(filename);
        result.extractedFiles.push(
          new File([content], filename, { type: mimeType }),
        );
        result.extractedCount++;
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : "Unknown error";
        result.errors.push(`Failed to extract "${filename}": ${errorMessage}`);
      }
    }

    if (onProgress) {
      onProgress({
        currentFile: "",
        extractedCount: result.extractedCount,
        totalFiles: result.totalFiles,
        progress: 100,
      });
    }

    result.success = result.extractedFiles.length > 0;
    return result;
  }

  /**
   * Get MIME type based on file extension
   */
  private getMimeTypeFromExtension(fileName: string): string {
    const ext = fileName.toLowerCase().split(".").pop();

    const mimeTypes: Record<string, string> = {
      // Images
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      bmp: "image/bmp",
      svg: "image/svg+xml",
      tiff: "image/tiff",
      tif: "image/tiff",

      // Documents
      pdf: "application/pdf",
      txt: "text/plain",
      html: "text/html",
      css: "text/css",
      js: "application/javascript",
      json: "application/json",
      xml: "application/xml",

      // Office documents
      doc: "application/msword",
      docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      xls: "application/vnd.ms-excel",
      xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",

      // Archives
      zip: "application/zip",
      rar: "application/x-rar-compressed",
    };

    return mimeTypes[ext || ""] || "application/octet-stream";
  }

  /**
   * Extract all files from ZIP and store them in IndexedDB with preserved history metadata
   * Used by both FileManager and FileEditor to avoid code duplication
   *
   * Note: HTML files will NOT be extracted - the ZIP is kept intact when HTML is detected
   *
   * @param zipFile - The ZIP file to extract from
   * @param zipStub - The StirlingFileStub for the ZIP (contains metadata to preserve)
   * @returns Object with success status, extracted stubs, and any errors
   */
  async extractAndStoreFilesWithHistory(
    zipFile: File,
    zipStub: StirlingFileStub,
  ): Promise<{
    success: boolean;
    extractedStubs: StirlingFileStub[];
    errors: string[];
  }> {
    const result = {
      success: false,
      extractedStubs: [] as StirlingFileStub[],
      errors: [] as string[],
    };

    try {
      // Check if ZIP contains HTML files - if so, don't extract
      const hasHtml = await this.containsHtmlFiles(zipFile);
      if (hasHtml) {
        result.errors.push(
          "ZIP contains HTML files and will not be auto-extracted. Download the ZIP to access the files.",
        );
        return result;
      }

      // Extract all files from ZIP (not just PDFs)
      const extractionResult = await this.extractAllFiles(zipFile);

      if (
        !extractionResult.success ||
        extractionResult.extractedFiles.length === 0
      ) {
        result.errors = extractionResult.errors;
        return result;
      }

      // Process each extracted file
      for (const extractedFile of extractionResult.extractedFiles) {
        try {
          // Generate thumbnail (works for PDFs and images)
          const thumbnail = await generateThumbnailForFile(extractedFile);

          // Create StirlingFile
          const newStirlingFile = createStirlingFile(extractedFile);

          // Create StirlingFileStub with ZIP's history metadata
          const stub: StirlingFileStub = {
            id: newStirlingFile.fileId,
            name: extractedFile.name,
            size: extractedFile.size,
            type: extractedFile.type,
            lastModified: extractedFile.lastModified,
            quickKey: newStirlingFile.quickKey,
            createdAt: Date.now(),
            isLeaf: true,
            // Preserve ZIP's history - unzipping is NOT a tool operation
            originalFileId: zipStub.originalFileId,
            parentFileId: zipStub.parentFileId,
            versionNumber: zipStub.versionNumber,
            toolHistory: zipStub.toolHistory || [],
            thumbnailUrl: thumbnail,
          };

          // Store in IndexedDB
          await fileStorage.storeStirlingFile(newStirlingFile, stub);

          result.extractedStubs.push(stub);
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : "Unknown error";
          result.errors.push(
            `Failed to process "${extractedFile.name}": ${errorMessage}`,
          );
        }
      }

      result.success = result.extractedStubs.length > 0;
      return result;
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "Unknown error";
      result.errors.push(`Failed to extract ZIP file: ${errorMessage}`);
      return result;
    }
  }
}

// Export singleton instance
export const zipFileService = new ZipFileService();
