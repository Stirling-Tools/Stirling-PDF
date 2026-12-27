import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import {
  ARTIFACT_TAG,
  addTagMark,
  innermostMcid,
  markListKey,
  readTagMarks,
  removeTagMark,
  type TagMark,
} from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";

/** A page object to retag, and the marks it loses. */
export interface ObjectRetag {
  ptr: number;
  dropped: readonly TagMark[];
}

/**
 * Replace the object's dropped marks with `tag`. Throws when PDFium refuses,
 * having put back the marks it removed, so the object is as it was.
 */
export function retagObject(
  doc: EditorDocument,
  object: ObjectRetag,
  tag: TagMark,
): void {
  const removed: TagMark[] = [];
  try {
    for (const dropped of [...object.dropped].reverse()) {
      if (!removeTagMark(doc.module, object.ptr, dropped.name)) {
        throw new Error("PDFium could not remove a tag");
      }
      removed.push(dropped);
    }
    if (!addTagMark(doc.module, doc.docPtr, object.ptr, tag)) {
      throw new Error("PDFium could not tag the content");
    }
  } catch (err) {
    // Outermost first, so the marks nest as they did.
    for (const mark of removed.reverse()) {
      addTagMark(doc.module, doc.docPtr, object.ptr, mark);
    }
    throw err;
  }
}

/** Undo retagObject, which gave the object a tag named `name`. Best effort. */
export function restoreObject(
  doc: EditorDocument,
  object: ObjectRetag,
  name: string,
): void {
  removeTagMark(doc.module, object.ptr, name);
  for (const dropped of object.dropped) {
    addTagMark(doc.module, doc.docPtr, object.ptr, dropped);
  }
}

/**
 * The objects to retag so each mark list is retagged once (markListKey): a second
 * object on a list already retagged would find its marks gone.
 */
export function oneObjectPerMarkList(
  m: WrappedPdfiumModule,
  objects: readonly ObjectRetag[],
): ObjectRetag[] {
  const seen = new Set<number>();
  return objects.filter(({ ptr }) => {
    const key = markListKey(m, ptr);
    if (key === null) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Re-read the MCID and artifact marking of each shape the page draws itself,
 * after a command that retags page objects wholesale, so the review sees what
 * the content now carries.
 */
export function syncShapeTags(doc: EditorDocument, page: Page): void {
  for (const shape of page.shapes) {
    if (shape.containerPtr !== 0) continue;
    const marks = readTagMarks(doc.module, shape.pdfiumObjPtr);
    shape.artifact = marks.some((mark) => mark.name === ARTIFACT_TAG);
    shape.mcid = shape.artifact ? null : innermostMcid(marks);
  }
}
