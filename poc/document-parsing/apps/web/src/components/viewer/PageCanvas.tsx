import { useEffect, useRef, useState } from "react";
import { renderPage, type PDFDocumentProxy } from "../../lib/pdf";

interface Props {
  pdf: PDFDocumentProxy;
  page: number;
  width: number;
}

export function PageCanvas({ pdf, page, width }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"rendering" | "done" | "error">("rendering");

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || width <= 0) return;
    let cancel = () => {};
    let alive = true;
    setState("rendering");
    pdf
      .getPage(page)
      .then((p) => {
        if (!alive) return;
        const job = renderPage(p, canvas, width);
        cancel = job.cancel;
        return job.promise;
      })
      .then(() => alive && setState("done"))
      .catch((err: Error) => alive && err?.name !== "RenderingCancelledException" && setState("error"));
    return () => {
      alive = false;
      cancel();
    };
  }, [pdf, page, width]);

  return (
    <>
      <canvas ref={ref} className="page-canvas" style={{ width, opacity: state === "done" ? 1 : 0.35 }} />
      {state === "error" && <div className="page-error">Could not draw page {page}</div>}
    </>
  );
}
