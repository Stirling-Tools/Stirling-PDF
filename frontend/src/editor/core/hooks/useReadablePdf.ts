import { useMemo } from "react";
import { usePdfAccess } from "@editor/hooks/usePdfAccess";
import { useRightsManagedPdf } from "@editor/hooks/useRightsManagedPdf";

export interface ReadablePdf {
  file: File;
  password?: string;
}

export function useReadablePdf(
  file: File | null | undefined,
): ReadablePdf | null {
  const rightsManaged = useRightsManagedPdf(file, {
    openWithOnlyAccount: true,
  });
  const access = usePdfAccess(file);
  const plaintext =
    rightsManaged.status === "opened" ? rightsManaged.opened.plaintext : null;
  const readAsStored = rightsManaged.status === "none";
  const password = access?.encrypted ? access.password : undefined;

  return useMemo(() => {
    if (plaintext) return { file: plaintext };
    if (!file || !readAsStored) return null;
    return { file, password };
  }, [file, plaintext, readAsStored, password]);
}
