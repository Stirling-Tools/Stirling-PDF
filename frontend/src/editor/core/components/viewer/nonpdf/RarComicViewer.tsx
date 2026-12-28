import { useCallback } from "react";
import { ConvertedPreview } from "@editor/components/viewer/nonpdf/ConvertedPreview";
import {
  useFileManagement,
  useFileSelectors,
} from "@editor/contexts/FileContext";
import { useIndexedDB } from "@editor/contexts/IndexedDBContext";
import { isStirlingFile } from "@editor/types/fileContext";
import { generateThumbnailForFile } from "@editor/utils/thumbnailUtils";

/**
 * A comic only the backend can unpack. Its converted first page is kept as the
 * file's thumbnail, since the browser cannot draw one from the RAR itself.
 */
export function RarComicViewer({ file }: { file: File }) {
  const { updateStirlingFileStub } = useFileManagement();
  const selectors = useFileSelectors();
  const { updateThumbnail } = useIndexedDB();

  const saveCover = useCallback(
    async (pdf: File) => {
      // A comic opened from inside a ZIP has no library entry of its own.
      if (!isStirlingFile(file)) return;
      const { fileId } = file;
      if (selectors.getStirlingFileStub(fileId)?.thumbnailUrl) return;
      const thumbnailUrl = await generateThumbnailForFile(pdf);
      if (!thumbnailUrl) return;
      updateStirlingFileStub(fileId, { thumbnailUrl });
      await updateThumbnail(fileId, thumbnailUrl);
    },
    [file, selectors, updateStirlingFileStub, updateThumbnail],
  );

  return <ConvertedPreview file={file} onConverted={saveCover} />;
}
