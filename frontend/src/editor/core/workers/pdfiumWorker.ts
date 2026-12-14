/**
 * Combined PDFium worker entry: one bundle serving both the access-probe and
 * render protocols. Each client instantiates its own Worker from this URL, so
 * threads and WASM heaps stay isolated exactly as with the two separate
 * entries; only the duplicated PDFium glue ships once.
 */
import {
  handlePdfAccessMessage,
  type PdfAccessRequest,
  type PdfAccessWarmup,
} from "@editor/workers/pdfAccessWorker";
import {
  handlePdfRenderMessage,
  type PdfRenderRequest,
} from "@editor/workers/pdfRenderWorker";

type PdfiumWorkerRequest =
  | PdfAccessRequest
  | PdfAccessWarmup
  | PdfRenderRequest;

self.onmessage = (event: MessageEvent<PdfiumWorkerRequest>) => {
  const data = event.data;
  if ("file" in data || "warmup" in data) {
    void handlePdfAccessMessage(data);
  } else {
    handlePdfRenderMessage(data);
  }
};
