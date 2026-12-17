import { useEffect, useState } from "react";
import { openPdf, pageSizes, type OpenedPdf, type PageSize, type PDFDocumentProxy } from "../lib/pdf";

export interface LoadedPdf {
  pdf: PDFDocumentProxy;
  sizes: PageSize[];
}

export function usePdf(bytes: Uint8Array | null): { loaded: LoadedPdf | null; error: string | null } {
  const [loaded, setLoaded] = useState<LoadedPdf | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoaded(null);
    setError(null);
    if (!bytes) return;
    let alive = true;
    let opened: OpenedPdf | null = null;
    openPdf(bytes)
      .then(async (o) => {
        opened = o;
        if (!alive) return void o.destroy();
        const sizes = await pageSizes(o.pdf);
        if (alive) setLoaded({ pdf: o.pdf, sizes });
      })
      .catch((err: Error) => alive && setError(`Could not open this PDF: ${err.message}`));
    return () => {
      alive = false;
      void opened?.destroy();
    };
  }, [bytes]);

  return { loaded, error };
}
