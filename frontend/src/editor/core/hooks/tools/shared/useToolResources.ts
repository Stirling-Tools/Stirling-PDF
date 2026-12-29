import { useState, useCallback, useEffect, useRef } from "react";
import {
  generateThumbnailForFile,
  generateThumbnailWithMetadata,
  ThumbnailWithMetadata,
} from "@editor/utils/thumbnailUtils";
import { mapWithConcurrency } from "@editor/utils/concurrency";
import { zipFileService } from "@editor/services/zipFileService";
import { usePreferences } from "@editor/contexts/PreferencesContext";

const THUMBNAIL_CONCURRENCY = 4;

export const useToolResources = () => {
  const { preferences } = usePreferences();
  const [blobUrls, setBlobUrls] = useState<string[]>([]);

  const addBlobUrl = useCallback((url: string) => {
    setBlobUrls((prev) => [...prev, url]);
  }, []);

  const cleanupBlobUrls = useCallback(() => {
    setBlobUrls((prev) => {
      prev.forEach((url) => {
        try {
          URL.revokeObjectURL(url);
        } catch (error) {
          console.warn("Failed to revoke blob URL:", error);
        }
      });
      return [];
    });
  }, []);

  const blobUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    blobUrlsRef.current = blobUrls;
  }, [blobUrls]);

  useEffect(() => {
    return () => {
      blobUrlsRef.current.forEach((url) => {
        try {
          URL.revokeObjectURL(url);
        } catch (error) {
          console.warn("Failed to revoke blob URL during cleanup:", error);
        }
      });
    };
  }, []);

  const generateThumbnails = useCallback(
    async (files: File[]): Promise<string[]> =>
      mapWithConcurrency(files, THUMBNAIL_CONCURRENCY, async (file) => {
        try {
          return await generateThumbnailForFile(file);
        } catch (error) {
          console.warn(`Failed to generate thumbnail for ${file.name}:`, error);
          return "";
        }
      }),
    [],
  );

  const generateThumbnailsWithMetadata = useCallback(
    async (files: File[]): Promise<ThumbnailWithMetadata[]> =>
      mapWithConcurrency(files, THUMBNAIL_CONCURRENCY, async (file) => {
        try {
          return await generateThumbnailWithMetadata(file);
        } catch (error) {
          console.warn(
            `Failed to generate thumbnail with metadata for ${file.name}:`,
            error,
          );
          return { thumbnail: "", pageCount: 1 };
        }
      }),
    [],
  );

  const extractZipFiles = useCallback(
    async (
      zipBlob: Blob,
      skipAutoUnzip = false,
      confirmLargeExtraction?: (
        fileCount: number,
        fileName: string,
      ) => Promise<boolean>,
    ): Promise<File[]> => {
      try {
        return await zipFileService.extractWithPreferences(zipBlob, {
          autoUnzip: preferences.autoUnzip,
          autoUnzipFileLimit: preferences.autoUnzipFileLimit,
          skipAutoUnzip,
          confirmLargeExtraction,
        });
      } catch (error) {
        console.error("useToolResources.extractZipFiles - Error:", error);
        return [];
      }
    },
    [preferences.autoUnzip, preferences.autoUnzipFileLimit],
  );

  const createDownloadInfo = useCallback(
    async (
      files: File[],
      operationType: string,
      existingZipBlob?: Blob | null,
    ): Promise<{ url: string; filename: string }> => {
      if (files.length === 1) {
        const url = URL.createObjectURL(files[0]);
        addBlobUrl(url);
        return { url, filename: files[0].name };
      }

      if (existingZipBlob) {
        const url = URL.createObjectURL(existingZipBlob);
        addBlobUrl(url);
        return { url, filename: `${operationType}_results.zip` };
      }

      const { zipFile } = await zipFileService.createZipFromFiles(
        files,
        `${operationType}_results.zip`,
      );
      const url = URL.createObjectURL(zipFile);
      addBlobUrl(url);

      return { url, filename: zipFile.name };
    },
    [addBlobUrl],
  );

  return {
    generateThumbnails,
    generateThumbnailsWithMetadata,
    createDownloadInfo,
    extractZipFiles,
    cleanupBlobUrls,
  };
};
