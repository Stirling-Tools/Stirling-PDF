import { useMemo } from "react";
import { purviewEnabled } from "@editor/services/purview";
import { usePdfAccess } from "@editor/hooks/usePdfAccess";
import { useRightsManagedPdf } from "@editor/hooks/useRightsManagedPdf";

export interface ReadablePdf {
  file: File;
  password?: string;
}

/** What a preview should read. With Purview off that is always the file as stored. */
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
  const password =
    purviewEnabled() && access?.encrypted ? access.password : undefined;

  return useMemo(() => {
    if (plaintext) return { file: plaintext };
    if (!file || !readAsStored) return null;
    return { file, password };
  }, [file, plaintext, readAsStored, password]);
}
