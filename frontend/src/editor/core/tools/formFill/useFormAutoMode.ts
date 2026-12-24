import { useEffect, useRef } from "react";
import { useFormFill } from "@editor/tools/formFill/FormFillContext";

/** Chooses Create only after PDFBox has confirmed the current file has no fields. */
export function useFormAutoMode(
  fileKey: string | null,
  active: boolean,
  // A Purview PDF since opened: its cover had no fields, so that choice may be undone.
  opened = false,
) {
  const { state, mode, setMode, forFileId, activeProviderName, saving } =
    useFormFill();
  const decidedFileRef = useRef<string | null>(null);
  const choseCreateRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      !active ||
      saving ||
      state.loading ||
      state.error ||
      activeProviderName !== "pdfbox" ||
      !fileKey ||
      forFileId !== fileKey
    )
      return;
    if (decidedFileRef.current === fileKey) {
      if (!opened || choseCreateRef.current !== fileKey) return;
      if (state.fields.length === 0) return;
      choseCreateRef.current = null;
      if (mode === "create") setMode("fill");
      return;
    }
    decidedFileRef.current = fileKey;
    if (state.fields.length === 0 && mode === "fill") {
      choseCreateRef.current = fileKey;
      setMode("create");
    }
  }, [
    active,
    opened,
    saving,
    state.loading,
    state.error,
    state.fields.length,
    activeProviderName,
    fileKey,
    forFileId,
    mode,
    setMode,
  ]);
}
