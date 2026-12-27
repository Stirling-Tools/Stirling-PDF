import type {
  PageRect,
  ShapeObjectSnapshot,
} from "@editor/tools/pdfTextEditor/types";

/** A vector path object on a page; `bounds` is in raw PDF page space. */
export class ShapeObject {
  readonly id: string;
  readonly pageIndex: number;
  pdfiumObjPtr: number;
  /** Owning form XObject, or 0 when the shape sits on the page. */
  containerPtr: number;
  bounds: PageRect;
  /**
   * The page's MCID for the shape, as ImageObject.mcid. Changed by
   * TagGraphicCommand, along with the object's marks.
   */
  mcid: number | null;
  artifact: boolean;

  constructor(
    init: Omit<ShapeObjectSnapshot, "movable"> & {
      pdfiumObjPtr: number;
      containerPtr: number;
    },
  ) {
    this.id = init.id;
    this.pageIndex = init.pageIndex;
    this.pdfiumObjPtr = init.pdfiumObjPtr;
    this.containerPtr = init.containerPtr;
    this.bounds = init.bounds;
    this.mcid = init.mcid ?? null;
    this.artifact = init.artifact ?? false;
  }

  snapshot(): ShapeObjectSnapshot {
    return {
      id: this.id,
      pageIndex: this.pageIndex,
      bounds: { ...this.bounds },
      movable: this.containerPtr === 0,
      mcid: this.mcid ?? undefined,
      artifact: this.artifact || undefined,
    };
  }
}
