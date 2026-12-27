import { createContext, useContext } from "react";
import type { FileId } from "@editor/types/file";
import { useReviewFontEmbedding } from "@editor/tools/pdfTextEditor/store/reviewFontEmbedding";

/** A checked file whose fonts the report can ask the review to embed. */
export interface CheckedFileFonts {
  fileId: FileId;
  editable: boolean;
  /** Opens the file in the review, which embeds its fonts and reopens the result. */
  request: () => void;
}

/** The report's file's fonts; null where the report cannot have them embedded. */
export const FontEmbeddingContext = createContext<CheckedFileFonts | null>(
  null,
);

export interface FontEmbeddingFix {
  editable: boolean;
  /** The review has edits that embedding would save unasked. */
  unsaved: boolean;
  running: boolean;
  apply: () => void;
}

/**
 * The fix for fonts the file does not carry: the review's state while the
 * review has the file open, the report's otherwise. Subscribes to the review,
 * so call it in the controls that show it.
 */
export function useFontEmbeddingFix(): FontEmbeddingFix | null {
  const file = useContext(FontEmbeddingContext);
  const { open } = useReviewFontEmbedding();
  if (!file) return null;
  const live = open?.fileId === file.fileId ? open : null;
  return {
    editable: live ? live.editable : file.editable,
    unsaved: live?.unsaved ?? false,
    running: live?.running ?? false,
    apply: file.request,
  };
}
