import {
  readWorkbook,
  type SheetData,
} from "@editor/components/viewer/nonpdf/workbook";

export type WorkbookResponse = { sheets: SheetData[] } | { error: string };

self.onmessage = (event: MessageEvent<ArrayBuffer>) => {
  let response: WorkbookResponse;
  try {
    response = { sheets: readWorkbook(event.data) };
  } catch (error) {
    response = {
      error: error instanceof Error ? error.message : String(error),
    };
  }
  self.postMessage(response);
};
