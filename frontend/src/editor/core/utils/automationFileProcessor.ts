/**
 * File processing utilities specifically for automation workflows
 */

import apiClient from "@editor/services/apiClient";
import { zipFileService } from "@editor/services/zipFileService";
import { ResourceManager } from "@editor/utils/resourceManager";
import { AUTOMATION_CONSTANTS } from "@editor/constants/automation";
import { extractErrorMessage } from "@editor/utils/toolErrorHandler";

export interface AutomationProcessingOptions {
  timeout?: number;
  responseType?: "blob" | "json";
}

export interface AutomationProcessingResult {
  success: boolean;
  files: File[];
  errors: string[];
}

export class AutomationFileProcessor {
  /**
   * Extract files from a ZIP blob during automation execution, with fallback for non-ZIP files
   * Extracts all file types (PDFs, images, etc.) except HTML files which stay zipped
   */
  static async extractAutomationZipFiles(
    blob: Blob,
  ): Promise<AutomationProcessingResult> {
    try {
      const zipFile = ResourceManager.createTimestampedFile(
        blob,
        AUTOMATION_CONSTANTS.RESPONSE_ZIP_PREFIX,
        ".zip",
        "application/zip",
      );

      const extracted = await zipFileService.extractWithPreferences(zipFile, {
        autoUnzip: true,
        autoUnzipFileLimit: Number.POSITIVE_INFINITY,
        skipAutoUnzip: true,
      });

      return {
        success: true,
        files: extracted,
        errors: [],
      };
    } catch (error) {
      console.warn(
        "Failed to extract automation ZIP files, keeping as ZIP:",
        error,
      );
      // Fallback: keep as ZIP file for next automation step to handle
      const fallbackFile = ResourceManager.createTimestampedFile(
        blob,
        AUTOMATION_CONSTANTS.RESPONSE_ZIP_PREFIX,
        ".zip",
        "application/zip",
      );

      return {
        success: true,
        files: [fallbackFile],
        errors: [`ZIP extraction failed, kept as ZIP: ${error}`],
      };
    }
  }

  /**
   * Process a single file through an automation step
   */
  static async processAutomationSingleFile(
    endpoint: string,
    formData: FormData,
    originalFileName: string,
    options: AutomationProcessingOptions = {},
  ): Promise<AutomationProcessingResult> {
    try {
      const response = await apiClient.post(endpoint, formData, {
        responseType: options.responseType || "blob",
        ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
      });

      if (response.status !== 200) {
        return {
          success: false,
          files: [],
          errors: [
            `Automation step failed - HTTP ${response.status}: ${response.statusText}`,
          ],
        };
      }

      const resultFile = ResourceManager.createResultFile(
        response.data,
        originalFileName,
        AUTOMATION_CONSTANTS.FILE_PREFIX,
      );

      return {
        success: true,
        files: [resultFile],
        errors: [],
      };
    } catch (error) {
      return {
        success: false,
        files: [],
        errors: [`Automation step failed: ${extractErrorMessage(error)}`],
      };
    }
  }

  /**
   * Process multiple files through an automation step
   */
  static async processAutomationMultipleFiles(
    endpoint: string,
    formData: FormData,
    options: AutomationProcessingOptions = {},
  ): Promise<AutomationProcessingResult> {
    try {
      const response = await apiClient.post(endpoint, formData, {
        responseType: options.responseType || "blob",
        ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
      });

      if (response.status !== 200) {
        return {
          success: false,
          files: [],
          errors: [
            `Automation step failed - HTTP ${response.status}: ${response.statusText}`,
          ],
        };
      }

      // Multi-file responses are typically ZIP files
      return await this.extractAutomationZipFiles(response.data);
    } catch (error) {
      return {
        success: false,
        files: [],
        errors: [`Automation step failed: ${extractErrorMessage(error)}`],
      };
    }
  }

  /**
   * Build form data for automation tool operations
   */
  static buildAutomationFormData(
    parameters: Record<string, unknown>,
    files: File | File[],
    fileFieldName: string = "fileInput",
  ): FormData {
    const formData = new FormData();

    // Add files
    if (Array.isArray(files)) {
      files.forEach((file) => formData.append(fileFieldName, file));
    } else {
      formData.append(fileFieldName, files);
    }

    // Add parameters. FormData coerces non-Blob values to strings; do it
    // explicitly so the value type is honest.
    Object.entries(parameters).forEach(([key, value]) => {
      if (Array.isArray(value)) {
        value.forEach((item) =>
          formData.append(key, item instanceof Blob ? item : String(item)),
        );
      } else if (value !== undefined && value !== null) {
        formData.append(key, value instanceof Blob ? value : String(value));
      }
    });

    return formData;
  }
}
