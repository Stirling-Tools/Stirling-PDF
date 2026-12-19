import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import {
  closeDocAndFreeBuffer,
  getPdfiumModule,
  openRawDocument,
} from "@editor/services/pdfiumService";
import { Page } from "@editor/tools/pdfTextEditor/model/Page";
import type { CommentEdit } from "@editor/tools/pdfTextEditor/model/PageComments";
import { documentClosed } from "@editor/tools/pdfTextEditor/pdfium/pointerCaches";
import {
  PageStructure,
  addedTableMcid,
  givenMcids,
  isDescribableType,
  isInlineType,
  type AddedElement,
  BLOCK_CONTAINER_TYPES,
  BLOCK_GROUP_ITEMS,
  type AddedTable,
  type BlockGroupType,
  type CaptionHolder,
  type CutElement,
  type DescriptionBlocker,
  type GroupBlocker,
  type ListNumbering,
  type ReadOnlyReason,
  type RetagBlocker,
} from "@editor/tools/pdfTextEditor/model/PageStructure";
import type { CaptionTarget } from "@editor/tools/pdfTextEditor/pdfdoc/passes/captionElements";
import {
  effectiveLanguage,
  type TextLanguage,
} from "@editor/tools/pdfTextEditor/model/languageTag";
import type { AnnotationEdit } from "@editor/tools/pdfTextEditor/pdfdoc/passes/applyAnnotationEdits";
import type { StructureEdit } from "@editor/tools/pdfTextEditor/pdfdoc/passes/applyStructureEdits";
import type {
  McidRef,
  UnitRef,
} from "@editor/tools/pdfTextEditor/pdfdoc/passes/orderElements";
import {
  readPageStructure,
  readString,
} from "@editor/tools/pdfTextEditor/pdfium/PdfiumStructureReader";
import {
  artifactMarkRefs,
  carriedMcids,
  forgetArtifactKinds,
  forgetArtifactMarks,
  registerArtifactKinds,
  type ArtifactMarkRef,
} from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";
import {
  readFileArtifactKinds,
  refreshArtifactTags,
} from "@editor/tools/pdfTextEditor/model/fileArtifactKinds";
import {
  formLiftHazards,
  type FormNode,
} from "@editor/tools/pdfTextEditor/pdfdoc/formLocalResources";
import { RawPdf } from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import { unnamedFontDrawOrder } from "@editor/tools/pdfTextEditor/pdfdoc/descriptorFontNames";
import {
  readConformanceClaim,
  type FileConformanceClaim,
  type PdfUaPart,
} from "@editor/tools/pdfTextEditor/pdfdoc/passes/conformanceClaim";
import {
  readTitleSettings,
  type FileTitleSettings,
} from "@editor/tools/pdfTextEditor/pdfdoc/passes/documentTitle";
import {
  readTabOrder,
  type FileTabOrder,
} from "@editor/tools/pdfTextEditor/pdfdoc/passes/structureTabOrder";
import {
  fileStructureOf,
  type FileList,
  type FileStructure,
} from "@editor/tools/pdfTextEditor/pdfdoc/readFileStructure";
import {
  isHeadingType,
  type StructureRole,
  type StructureType,
} from "@editor/tools/pdfTextEditor/model/structureTypes";
import {
  sameCellTag,
  type CellTag,
  type TaggedTable,
} from "@editor/tools/pdfTextEditor/model/tableTags";
import type { DocumentHeading } from "@editor/tools/pdfTextEditor/util/headingOutline";
import {
  displayBox,
  precedingTaggedMcid,
  taggedContentInReadingOrder,
  taggedMcidBeforeAnnotation,
  type DisplayBox,
} from "@editor/tools/pdfTextEditor/util/elementPlacement";
import {
  layoutOrder,
  textDirection,
  pageRules,
} from "@editor/tools/pdfTextEditor/util/layoutOrder";
import { fieldAnchor } from "@editor/tools/pdfTextEditor/util/formLabel";
import type { FieldTooltips } from "@editor/tools/pdfTextEditor/model/PageFormFields";
import { DisplayTransform } from "@editor/tools/pdfTextEditor/model/DisplayTransform";
import {
  FileReadingOrder,
  inSessionOrder,
  type ReadingUnit,
} from "@editor/tools/pdfTextEditor/model/readingOrder";
import { FontRef } from "@editor/tools/pdfTextEditor/model/FontRef";
import { prepareForEditing } from "@editor/tools/pdfTextEditor/pdfdoc/prepareForEditing";
import {
  SCRATCH,
  releaseScratch,
  scratchPtr,
} from "@editor/tools/pdfTextEditor/util/wasmScratch";

/** PDFium's page count, cut short at the first page it cannot find (see `pageCount`). */
function loadablePageCount(m: WrappedPdfiumModule, docPtr: number): number {
  const total = m.FPDF_GetPageCount(docPtr);
  const size = scratchPtr(m, SCRATCH.documentPageSize, 8);
  let found = 0;
  while (found < total && m.FPDF_GetPageSizeByIndexF(docPtr, found, size))
    found++;
  return found;
}

// Lifetime-managed PDFium document wrapper for the PDF text editor. - Opens a
// raw PDFium document pointer from bytes.
// Above this the save-time repairs are skipped rather than keeping a second
// full copy of the file alive for the session.
const MAX_RETAINED_BYTES = 64 * 1024 * 1024;
const EMPTY = new Uint8Array(0);
/** How long the file stays parsed after the last artifact kind read, for the pages read next. */
const RAW_PDF_GRACE_MS = 10_000;

/** A list the file tags, as the session has it. */
export interface FileListState {
  key: string;
  /** Its items, its nested lists' included. */
  items: number;
  /** Why the session cannot untag it; null when it can. */
  cannotEdit: ReadOnlyReason | "unaddressed" | null;
}

/** A retag of one of the file's blocks, with the content the save addresses it by. */
export interface BlockRetag {
  pageIndex: number;
  mcid: number;
  type: StructureType;
}

/** Content on a page, by its MCID. */
export interface ContentRef {
  pageIndex: number;
  mcid: number;
}

/** A block in a group the session makes, by text on its page it owns. */
export interface GroupMember {
  pageIndex: number;
  mcid: number;
  /** Its documentBlockId. */
  key: string;
  /**
   * How deep it sits: 0 in the group itself, one more in a group nested in
   * the member before it at one less, such as a sub-list in a list item. The
   * save reads the levels as nestable makes them.
   */
  level: number;
  /** How a list item's label numbers it; null for a member with none. */
  numbering: ListNumbering | null;
}

/** Where a block sits in the group it joins. */
export type MemberPlace = Pick<GroupMember, "level" | "numbering">;

const TOP_LEVEL: MemberPlace = { level: 0, numbering: null };

/** A group the session makes. */
export interface SessionGroup {
  type: BlockGroupType;
  members: readonly GroupMember[];
}

export class EditorDocument {
  readonly module: WrappedPdfiumModule;
  readonly docPtr: number;
  /** Exactly the bytes PDFium was handed: the save-time repairs re-read them. */
  /** Empty when the file was too large to keep a second copy of. */
  readonly openedBytes: Uint8Array;
  private readonly pageCache: Map<number, Page>;
  private order: number[];
  private readonly openedOrder: string;
  private readonly copies = new Set<number>();
  private readonly resizedPages = new Set<number>();
  private saves = 0;
  private readonly structureCache = new Map<number, PageStructure>();
  /** Held here rather than per page: a field's widgets can sit on several pages. */
  private readonly fieldTooltips: FieldTooltips = new Map();
  /**
   * Unsaved retags by block key, each with the content the save addresses it
   * by. Held here rather than per page: an element spanning a page break is
   * one element.
   */
  private readonly retags = new Map<string, BlockRetag>();
  /** Unsaved /Lang changes to the file's blocks, by block key, held here as retags are. */
  private readonly blockLangs = new Map<
    string,
    { pageIndex: number; mcid: number; lang: string | null }
  >();
  /** Unsaved /Alt changes to the file's blocks, by block key, held here as retags are. */
  private readonly blockAlts = new Map<
    string,
    { pageIndex: number; mcid: number; alt: string | null }
  >();
  /**
   * Unsaved tags of the file's table cells, by cell key. Held here as
   * retags are: a table can span pages.
   */
  private readonly cellTags = new Map<string, CellTag>();
  /** The file's tables the session untagged, by table key: the save replaces each with paragraphs. */
  private readonly untaggedTables = new Set<string>();
  /** The file's lists the session untagged, by list key: the save replaces each with paragraphs. */
  private readonly untaggedLists = new Set<string>();
  /**
   * What the session made blocks captions of, by documentBlockId, each with text
   * on the page the block owns. Counts only while the block is a Caption, and
   * is kept when it is retagged as other text, so undoing that restores it.
   */
  private readonly captions = new Map<
    string,
    { pageIndex: number; mcid: number; holder: CaptionHolder }
  >();
  /**
   * Blocks the session wraps in a new element, by the first's documentBlockId: each
   * by text on its page it owns, in reading order.
   */
  private readonly groups = new Map<string, SessionGroup>();
  /** The file's reading units; null when only PDFium's view of the tags is available. */
  private readonly fileReadingOrder: FileReadingOrder | null;
  /** The order the session set for each page's reading units, by page index (see setReadingOrder). */
  private readonly readingOrders = new Map<number, readonly string[]>();
  /** The file's blocks' /Alt, by block key. */
  private readonly fileBlockAlts: ReadonlyMap<string, string | null>;
  /** See carried: set only while structureEdits runs, so deletions and undo show on the next call. */
  private carriedCache: Map<number, ReadonlySet<number>> | null = null;
  /** See FileBlock.placement, by block key. */
  private readonly fileBlockPlacements: ReadonlyMap<string, string>;
  /** The element each of the file's blocks is a kid of, by block key; null at the top of the tree. */
  private readonly fileBlockParents: ReadonlyMap<
    string,
    (StructureRole & { key: string }) | null
  >;
  /**
   * The file's own Captions, by the key of the element each captions: text
   * the Caption owns, null for one drawing none.
   */
  private readonly fileCaptions: ReadonlyMap<string, ContentRef | null>;
  /** The catalog /Lang as the file has it; null when it has none. */
  private readonly fileDocumentLang: string | null;
  /** The session's catalog /Lang; undefined when unchanged. */
  private documentLangEdit: string | null | undefined;
  /** The file's own structure tree; null when only PDFium's view is available. */
  private readonly fileStructure: FileStructure | null;
  /** See formLiftHazards; null when the file was not kept, so they are unknown. */
  private readonly formHazards: Map<number, FormNode[]> | null;
  private readonly unnamedFontOrder: Map<number, Array<string | null>>;
  private marked: boolean;
  /** The PDF/UA claim as the file has it; null when the file was not read. */
  private readonly fileClaim: FileConformanceClaim | null;
  /** The session's PDF/UA claim; undefined when unchanged. */
  private claimEdit: PdfUaPart | null | undefined;
  /** The Info dictionary's /Title as the file has it; null when it has none. */
  private readonly fileInfoTitle: string | null;
  /** The file's XMP title and title display; null when the file was not read. */
  private readonly fileTitleSettings: FileTitleSettings | null;
  /** The session's title, written with /DisplayDocTitle; undefined when unchanged. */
  private titleEdit: string | undefined;
  /** The file's page tab order; null when the file was not read. */
  private readonly fileTabOrder: FileTabOrder | null;
  /** The save must set /Tabs /S on every page. */
  private tabOrderEdit = false;
  private readonly ownedFonts: Map<string, FontRef>;
  private readonly _embeddedFontFiles: Uint8Array[] = [];
  private _disposed: boolean;
  // Form-fill environment. Widgets with no appearance stream are drawn ONLY by
  // this layer, so without it such fields are invisible in the editor while
  // being visible everywhere else in the app. Created lazily and left null when
  // the build lacks the entry points.
  private formEnvPtr: number | null = null;
  private formInfoPtr: number | null = null;
  private formEnvTried = false;
  private readonly formLoadedPages = new Set<number>();
  private scratch: EditorDocument | null = null;
  /** By page index, as each page is first read: the artifact marks whose kinds only the file names. */
  private readonly artifactMarks = new Map<number, ArtifactMarkRef[]>();
  private readonly artifactKindReads = new Map<number, Promise<boolean>>();
  private readonly artifactKindListeners = new Set<
    (pageIndex: number) => void
  >();
  /**
   * The opened bytes parsed, shared by the artifact kind reads in flight and
   * dropped soon after the last: it holds a second copy of the file.
   */
  private raw: {
    pdf: Promise<RawPdf | null>;
    reads: number;
    release?: ReturnType<typeof setTimeout>;
  } | null = null;

  private constructor(
    module: WrappedPdfiumModule,
    docPtr: number,
    openedBytes: Uint8Array,
    fileStructure: FileStructure | null,
    formHazards: Map<number, FormNode[]> | null,
    unnamedFontOrder: Map<number, Array<string | null>>,
    fileClaim: FileConformanceClaim | null,
    fileTitleSettings: FileTitleSettings | null,
    fileTabOrder: FileTabOrder | null,
  ) {
    this.module = module;
    this.fileClaim = fileClaim;
    this.fileTitleSettings = fileTitleSettings;
    this.fileTabOrder = fileTabOrder;
    this.fileInfoTitle = readInfoTitle(module, docPtr);
    this.formHazards = formHazards;
    this.unnamedFontOrder = unnamedFontOrder;
    this.docPtr = docPtr;
    this.openedBytes = openedBytes;
    this.fileStructure = fileStructure;
    this.fileBlockAlts = new Map(
      fileStructure?.blocks.map(({ key, alt }) => [key, alt]),
    );
    this.fileBlockParents = new Map(
      fileStructure?.blocks.map(({ key, parent }) => [key, parent]),
    );
    this.fileBlockPlacements = new Map(
      fileStructure?.blocks.map(({ key, placement }) => [key, placement]),
    );
    this.fileReadingOrder =
      fileStructure && new FileReadingOrder(fileStructure);
    this.fileCaptions = new Map(
      fileStructure?.blocks.flatMap(({ type, parent, pageIndex, mcids }) => {
        if (type !== "Caption" || !parent) return [];
        const drawn = pageIndex !== null && mcids.length > 0;
        return [[parent.key, drawn ? { pageIndex, mcid: mcids[0] } : null]];
      }),
    );
    this.fileDocumentLang = readCatalogLang(module, docPtr);
    this.marked = fileStructure?.marked ?? false;
    this.pageCache = new Map();
    this.ownedFonts = new Map();
    this._disposed = false;
    this.order = Array.from(
      { length: loadablePageCount(module, docPtr) },
      (_, i) => i,
    );
    this.openedOrder = this.order.join();
  }

  static async open(
    data: ArrayBuffer | Uint8Array,
    password?: string,
  ): Promise<EditorDocument> {
    const module = await getPdfiumModule();
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const prepared = await prepareForEditing(bytes);
    const docPtr = await openRawDocument(prepared, password);
    // PDFium already holds its own heap copy, so retaining these doubles the
    // footprint; past a point the gradient repair is not worth that.
    const keep = prepared.length <= MAX_RETAINED_BYTES ? prepared : EMPTY;
    const raw =
      keep.length > 0 ? await RawPdf.parse(keep).catch(() => null) : null;
    const fileStructure = raw ? safely(() => fileStructureOf(raw)) : null;
    const formHazards = raw
      ? await formLiftHazards(raw).catch(() => null)
      : null;
    const unnamedFontOrder = raw
      ? await unnamedFontDrawOrder(raw).catch(() => null)
      : null;
    const fileClaim = raw
      ? await readConformanceClaim(raw).catch(() => null)
      : null;
    const titleSettings = raw
      ? await readTitleSettings(raw).catch(() => null)
      : null;
    const tabOrder = raw ? safely(() => readTabOrder(raw)) : null;
    return new EditorDocument(
      module,
      docPtr,
      keep,
      fileStructure,
      formHazards,
      unnamedFontOrder ?? new Map(),
      fileClaim,
      titleSettings,
      tabOrder,
    );
  }

  claimUnnamedFontOrder(pageIndex: number): Array<string | null> | null {
    const order = this.unnamedFontOrder.get(pageIndex) ?? null;
    this.unnamedFontOrder.delete(pageIndex);
    return order;
  }

  /**
   * The forms page `pageIndex` draws, in drawing order, when one of them
   * would draw differently lifted onto the page (see formLiftHazards);
   * "none" when none would, and "unknown" when the file was not kept.
   */
  formHazardsOn(pageIndex: number): FormNode[] | "none" | "unknown" {
    if (!this.formHazards) return "unknown";
    return this.formHazards.get(pageIndex) ?? "none";
  }

  /** Page indices whose content stream has been regenerated this session. */
  regeneratedPages(): number[] {
    return this.loadedPages()
      .filter((p) => p.regenerated)
      .map((p) => p.index);
  }

  /**
   * PDFium's page count, cut short at the first page it cannot find. A page
   * tree that loops, or whose /Count overstates it, lists pages that are not
   * there, and one the editor cannot load would fail the whole open. Cutting
   * rather than skipping keeps every index PDFium's own, and the pages past
   * the cut stay in the file untouched.
   */
  get pageCount(): number {
    return loadablePageCount(this.module, this.docPtr);
  }

  get saving(): boolean {
    return this.saves > 0;
  }

  beginSave(): () => void {
    this.saves++;
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      this.saves--;
    };
  }

  displayOrder(): readonly number[] {
    return this.order;
  }

  setDisplayOrder(order: readonly number[]): void {
    this.order = [...order];
  }

  nextPage(index: number): number | null {
    const at = this.order.indexOf(index);
    return at >= 0 && at + 1 < this.order.length ? this.order[at + 1] : null;
  }

  positionOf(index: number): number {
    return this.order.indexOf(index);
  }

  appendBlankPage(width: number, height: number): number {
    const index = this.pageCount;
    const pagePtr = this.module.FPDFPage_New(this.docPtr, index, width, height);
    if (!pagePtr) throw new Error("PDFium could not add a page");
    this.module.FPDF_ClosePage(pagePtr);
    return index;
  }

  appendCopyFrom(sourceDoc: number, sourceIndex: number): number {
    const index = this.pageCount;
    const indices = this.module.pdfium.wasmExports.malloc(4);
    try {
      this.module.pdfium.setValue(indices, sourceIndex, "i32");
      if (
        !this.module.FPDF_ImportPagesByIndex(
          this.docPtr,
          sourceDoc,
          indices,
          1,
          index,
        )
      )
        throw new Error("PDFium could not copy the page");
    } finally {
      this.module.pdfium.wasmExports.free(indices);
    }
    this.copies.add(index);
    return index;
  }

  copiedPages(): ReadonlySet<number> {
    return this.copies;
  }

  noteResized(index: number): void {
    this.resizedPages.add(index);
    const page = this.pageCache.get(index);
    if (!page) return;
    page.width = this.module.FPDF_GetPageWidthF(page.pagePtr);
    page.height = this.module.FPDF_GetPageHeightF(page.pagePtr);
    page.display = DisplayTransform.fromPage(
      this.module,
      page.pagePtr,
      page.width,
      page.height,
    );
    page.bumpRevision();
  }

  pagesChanged(): boolean {
    return (
      this.order.join() !== this.openedOrder ||
      this.pageCount !== this.order.length ||
      this.resizedPages.size > 0
    );
  }

  get disposed(): boolean {
    return this._disposed;
  }

  // Form-fill environment for this document, or null when unavailable. The
  // caller must pair it with `notifyFormPageLoaded` before drawing a page.
  formEnvironment(): number | null {
    if (this.formEnvTried) return this.formEnvPtr;
    this.formEnvTried = true;
    const m = this.module as unknown as {
      PDFiumExt_OpenFormFillInfo?: () => number;
      PDFiumExt_InitFormFillEnvironment?: (doc: number, info: number) => number;
    };
    if (!m.PDFiumExt_OpenFormFillInfo || !m.PDFiumExt_InitFormFillEnvironment) {
      return null;
    }
    try {
      this.formInfoPtr = m.PDFiumExt_OpenFormFillInfo() || null;
      const env = this.formInfoPtr
        ? m.PDFiumExt_InitFormFillEnvironment(this.docPtr, this.formInfoPtr)
        : 0;
      this.formEnvPtr = env || null;
    } catch {
      this.formEnvPtr = null;
    }
    if (!this.formEnvPtr) this.closeFormInfo();
    return this.formEnvPtr;
  }

  private closeFormInfo(): void {
    if (!this.formInfoPtr) return;
    const m = this.module as unknown as {
      PDFiumExt_CloseFormFillInfo?: (info: number) => void;
    };
    try {
      m.PDFiumExt_CloseFormFillInfo?.(this.formInfoPtr);
    } catch {
      /* best-effort */
    }
    this.formInfoPtr = null;
  }

  /** Tell the form layer about a page once, before its first form draw. */
  notifyFormPageLoaded(page: Page): void {
    const env = this.formEnvironment();
    if (!env || this.formLoadedPages.has(page.pagePtr)) return;
    const m = this.module as unknown as {
      FORM_OnAfterLoadPage?: (pagePtr: number, env: number) => void;
    };
    if (!m.FORM_OnAfterLoadPage) return;
    try {
      m.FORM_OnAfterLoadPage(page.pagePtr, env);
      this.formLoadedPages.add(page.pagePtr);
    } catch {
      /* best-effort: the page still renders without the form layer */
    }
  }

  page(index: number): Page {
    const cached = this.pageCache.get(index);
    if (cached) return cached;
    const pagePtr = this.module.FPDF_LoadPage(this.docPtr, index);
    if (!pagePtr) {
      throw new Error(`EditorDocument: failed to load page ${index}`);
    }
    const width = this.module.FPDF_GetPageWidthF(pagePtr);
    const height = this.module.FPDF_GetPageHeightF(pagePtr);
    // CropBox/rotation transform for the screen boundary; identity for normal
    // pages (CropBox==MediaBox, /Rotate==0) so behaviour is unchanged there.
    const display = DisplayTransform.fromPage(
      this.module,
      pagePtr,
      width,
      height,
    );
    const page = new Page({ index, pagePtr, width, height, display });
    this.pageCache.set(index, page);
    return page;
  }

  /**
   * Note the page's artifact marks whose kinds only the file names, and
   * start reading those kinds. Must run as the page is first read, before
   * any edit and before any of its marks is read: PdfiumTextReader.populate
   * calls it.
   */
  claimArtifactMarks(pageIndex: number): void {
    if (this.artifactMarks.has(pageIndex)) return;
    const refs = artifactMarkRefs(this.module, this.page(pageIndex).pagePtr);
    forgetArtifactMarks(
      this.module,
      refs.map((ref) => ref.ptr),
    );
    this.artifactMarks.set(pageIndex, refs);
    if (refs.length > 0) void this.loadArtifactKinds(pageIndex);
  }

  /**
   * Resolves once the kinds the file names for the page's artifacts are
   * read: true when they were, the page's runs then carrying them and each
   * onArtifactKinds listener told. Never rejects.
   */
  loadArtifactKinds(pageIndex: number): Promise<boolean> {
    this.claimArtifactMarks(pageIndex);
    let read = this.artifactKindReads.get(pageIndex);
    if (!read) {
      read = this.readArtifactKinds(pageIndex).catch(() => false);
      this.artifactKindReads.set(pageIndex, read);
    }
    return read;
  }

  /** Hear of each page whose artifact kinds have been read. Returns the unsubscribe. */
  onArtifactKinds(listener: (pageIndex: number) => void): () => void {
    this.artifactKindListeners.add(listener);
    return () => this.artifactKindListeners.delete(listener);
  }

  private async readArtifactKinds(pageIndex: number): Promise<boolean> {
    const refs = this.artifactMarks.get(pageIndex) ?? [];
    if (refs.length === 0 || this.openedBytes.length === 0) return false;
    const kinds = await this.withRawPdf((pdf) => {
      const pageNum = pdf.encrypted ? null : pdf.pageNumberAt(pageIndex);
      return pageNum === null
        ? Promise.resolve(null)
        : readFileArtifactKinds(pdf, pageNum, refs);
    });
    if (!kinds || this._disposed) return false;
    const page = this.page(pageIndex);
    // Only marks still on the page: one an edit freed meanwhile may be
    // another page's by now.
    const live = new Set(
      artifactMarkRefs(this.module, page.pagePtr).map((ref) => ref.ptr),
    );
    registerArtifactKinds(
      this.module,
      this,
      new Map([...kinds].filter(([ptr]) => live.has(ptr))),
    );
    refreshArtifactTags(this.module, page);
    page.bumpRevision();
    for (const listener of this.artifactKindListeners) listener(pageIndex);
    return true;
  }

  private async withRawPdf<T>(
    read: (pdf: RawPdf) => Promise<T | null>,
  ): Promise<T | null> {
    this.raw ??= { pdf: RawPdf.parse(this.openedBytes), reads: 0 };
    const raw = this.raw;
    clearTimeout(raw.release);
    raw.reads += 1;
    try {
      const pdf = await raw.pdf;
      return pdf ? await read(pdf) : null;
    } finally {
      raw.reads -= 1;
      if (raw.reads === 0 && !this._disposed) {
        raw.release = setTimeout(() => {
          if (this.raw === raw) this.raw = null;
        }, RAW_PDF_GRACE_MS);
      }
    }
  }

  /**
   * The page's structure elements and their unsaved edits.
   */
  structure(pageIndex: number): PageStructure {
    const cached = this.structureCache.get(pageIndex);
    if (cached) return cached;
    const structure = this.readStructure(pageIndex);
    this.structureCache.set(pageIndex, structure);
    return structure;
  }

  private readStructure(pageIndex: number): PageStructure {
    // PDFium's tree is the fallback, read-only: its MCIDs carry no page, so
    // an edit made through it could land on the wrong element.
    if (!this.fileStructure) {
      return new PageStructure(
        readPageStructure(this.module, this.page(pageIndex).pagePtr),
        this.encrypted() ? "encrypted" : "unreadable",
      );
    }
    const page = this.fileStructure.pages.get(pageIndex);
    const annotations = {
      links: this.fileStructure.links.get(pageIndex) ?? [],
      widgets: this.fileStructure.widgets.get(pageIndex) ?? [],
      comments: this.fileStructure.comments.get(pageIndex) ?? [],
    };
    const retaggedAs = (key: string) => this.retaggedAs(key);
    const describedAs = (key: string) => this.blockDescription(key);
    const untaggedRole = (key: string) => this.untaggedRole(key);
    // PDF/UA-2 8.9.2.4.9 keeps popups out of the tree that PDF/UA-1 7.18.1 puts them in.
    const tagsPopups = () => this.conformanceClaim() !== 2;
    if (!page) {
      return new PageStructure(
        [],
        null,
        0,
        retaggedAs,
        annotations,
        this.fieldTooltips,
        describedAs,
        untaggedRole,
        tagsPopups,
      );
    }
    if (page.slotCount === null) return new PageStructure([], "unreadable");
    return new PageStructure(
      page.elements,
      null,
      page.slotCount,
      retaggedAs,
      annotations,
      this.fieldTooltips,
      describedAs,
      untaggedRole,
      tagsPopups,
    );
  }

  /**
   * The headings in reading order, the session's retags, decorative marks
   * and added elements applied. Null when the file's structure tree could not
   * be read, which leaves nothing to check them against.
   */
  headings(): DocumentHeading[] | null {
    if (!this.fileStructure) return null;
    const blocks: OutlineBlock[] = this.fileStructure.blocks
      .filter(
        ({ pageIndex, mcids }) => !this.markedDecorative(pageIndex, mcids),
      )
      .map(({ key, type, pageIndex, mcids }) => ({
        key,
        type: this.retaggedAs(key) ?? type,
        pageIndex,
        mcids,
      }));
    for (const [pageIndex, structure] of this.structureCache) {
      for (const edit of this.addedElementEdits(pageIndex, structure)) {
        const { type, after } = edit.newElement!;
        const anchor = after === null ? null : structure.block(after)?.key;
        blocks.splice(insertionPoint(blocks, pageIndex, anchor ?? null), 0, {
          key: structure.block(edit.mcid)!.key,
          type,
          pageIndex,
          mcids: [edit.mcid],
        });
      }
      for (const edit of this.cutEdits(pageIndex, structure)) {
        const owner = structure.element(edit.cut!.from[0])!.block.key;
        applyCut(blocks, pageIndex, edit, owner, structure);
      }
    }
    const shown = new Set(this.order);
    return blocks.flatMap(({ type, pageIndex, mcids, partOf }) =>
      isHeadingType(type) && (pageIndex === null || shown.has(pageIndex))
        ? [{ type, pageIndex, mcids, ...(partOf && { partOf }) }]
        : [],
    );
  }

  /** True when the session marked the block owning `mcids` decorative. */
  private markedDecorative(pageIndex: number | null, mcids: number[]): boolean {
    if (pageIndex === null || mcids.length === 0) return false;
    return this.structureCache.get(pageIndex)?.decorative(mcids[0]) ?? false;
  }

  /**
   * The table holding the content `mcid` marks, the session's edits applied;
   * null when it is in none.
   */
  table(pageIndex: number, mcid: number): TaggedTable | null {
    const structure = this.structure(pageIndex);
    const added = structure.addedTable(mcid);
    if (added) {
      const { rows, cols, cells } = added.table;
      return {
        key: `added:${added.key}`,
        rows,
        cols,
        cells: cells.map(({ mcid: content, ...cell }, index) => ({
          ...cell,
          key: addedCellKey(content, index),
        })),
        added: true,
        cell: cells.findIndex((cell) => cell.mcid === mcid),
        cannotEdit: structure.readOnly,
      };
    }
    const element = structure.element(mcid);
    const owners = this.fileStructure?.tableCells;
    const owner =
      element &&
      (owners?.get(element.key) ?? owners?.get(element.block.key) ?? null);
    const table = owner && this.fileStructure!.tables.get(owner.table);
    if (!owner || !table || this.untaggedTables.has(table.key)) return null;
    const cells = table.cells.map((cell) => ({
      ...cell,
      ...this.cellTags.get(cell.key),
    }));
    const cell = cells.findIndex(({ key }) => key === owner.cell);
    return {
      key: table.key,
      rows: table.rows,
      cols: table.cols,
      cells,
      added: false,
      cell: cell < 0 ? null : cell,
      cannotEdit: structure.readOnly ?? (table.address ? null : "unaddressed"),
    };
  }

  /**
   * Set the tags of cells of the table holding the content `mcid` marks, by
   * cell key (TaggedTableCell.key). A file cell set back to its own tag drops
   * the change. Throws when the table cannot be edited.
   */
  setTableCells(
    pageIndex: number,
    mcid: number,
    tags: ReadonlyMap<string, CellTag>,
  ): void {
    const table = this.table(pageIndex, mcid);
    if (!table) throw new Error(`MCID ${mcid} is in no table`);
    if (table.cannotEdit) {
      throw new Error(`The table cannot be edited: ${table.cannotEdit}`);
    }
    const structure = this.structure(pageIndex);
    const added = structure.addedTable(mcid);
    if (added) {
      const cells = added.table.cells.map((cell, index) => {
        const tag = tags.get(addedCellKey(cell.mcid, index));
        return tag ? { ...cell, type: tag.type, scope: tag.scope } : cell;
      });
      structure.setAddedTable(added.key, { ...added.table, cells });
      return;
    }
    const fileCells = this.fileStructure!.tables.get(table.key)!.cells;
    for (const [key, tag] of tags) {
      const own = fileCells.find((cell) => cell.key === key);
      if (!own) throw new Error(`The table has no cell ${key}`);
      if (sameCellTag(own, tag)) this.cellTags.delete(key);
      else this.cellTags.set(key, { type: tag.type, scope: tag.scope });
    }
    this.republishTable(table.key);
  }

  /**
   * Untag the file's table `key` (TaggedTable.key), or with `untagged` false
   * restore it: untagged, its cells read as paragraphs and the save replaces
   * it with them. Restoring drops the session's retags of those paragraphs,
   * which would otherwise retag the cells, and returns them for an undo to
   * put back (restoreRetags). Throws for a table the save cannot find.
   */
  setFileTableUntagged(
    key: string,
    untagged: boolean,
  ): Map<string, BlockRetag> {
    const table = this.fileStructure?.tables.get(key);
    if (!table?.address) throw new Error(`No editable table ${key}`);
    const dropped = new Map<string, BlockRetag>();
    this.republishTable(key);
    if (untagged) {
      this.untaggedTables.add(key);
      return dropped;
    }
    this.untaggedTables.delete(key);
    for (const cell of table.cells) {
      const retag = this.retags.get(cell.key);
      if (!retag) continue;
      dropped.set(cell.key, retag);
      this.retags.delete(cell.key);
    }
    return dropped;
  }

  /** Put back retags setFileTableUntagged or setFileListUntagged dropped. */
  restoreRetags(retags: ReadonlyMap<string, BlockRetag>): void {
    const tables = new Set<string>();
    const lists = new Set<string>();
    for (const [key, retag] of retags) {
      this.retags.set(key, retag);
      const table = this.fileStructure?.tableCells.get(key)?.table;
      if (table) tables.add(table);
      const list = this.fileStructure?.listOf.get(key);
      if (list) lists.add(list);
    }
    for (const table of tables) this.republishTable(table);
    for (const list of lists) this.republishList(list);
  }

  /**
   * Bumps every read page drawing part of the file's table `key`, so its
   * snapshot, and the badges drawn from it, follow a change to the table: a
   * table can span pages.
   */
  private republishTable(key: string): void {
    const owners = this.fileStructure?.tableCells;
    if (!owners) return;
    const inTable = (elementKey: string) =>
      owners.get(elementKey)?.table === key;
    for (const [index, structure] of this.structureCache) {
      const holds = structure.elements.some(
        (el) => inTable(el.key) || inTable(el.block.key),
      );
      if (holds) this.pageCache.get(index)?.bumpRevision();
    }
  }

  /**
   * The file's table the session untagged that the content `mcid` marks was
   * in; null when it is in none.
   */
  untaggedFileTable(
    pageIndex: number,
    mcid: number,
  ): { key: string; rows: number; cols: number } | null {
    const element = this.structure(pageIndex).element(mcid);
    const owners = this.fileStructure?.tableCells;
    const owner =
      element &&
      (owners?.get(element.key) ?? owners?.get(element.block.key) ?? null);
    if (!owner || !this.untaggedTables.has(owner.table)) return null;
    const { rows, cols } = this.fileStructure!.tables.get(owner.table)!;
    return { key: owner.table, rows, cols };
  }

  /** True when `key` is a cell's, of a table the session untagged. */
  private inUntaggedTable(key: string): boolean {
    const owner = this.fileStructure?.tableCells.get(key);
    return (
      !!owner && owner.cell === key && this.untaggedTables.has(owner.table)
    );
  }

  /**
   * The file's list holding the content `mcid` marks, unless the session
   * untagged it; null when it is in none.
   */
  fileList(pageIndex: number, mcid: number): FileListState | null {
    const list = this.listHolding(pageIndex, mcid);
    if (!list || this.untaggedLists.has(list.key)) return null;
    const cannotEdit =
      this.structure(pageIndex).readOnly ??
      (list.address ? null : "unaddressed");
    return { key: list.key, items: list.items.length, cannotEdit };
  }

  /**
   * The file's list the session untagged that the content `mcid` marks was
   * in; null when it is in none.
   */
  untaggedFileList(
    pageIndex: number,
    mcid: number,
  ): { key: string; items: number } | null {
    const list = this.listHolding(pageIndex, mcid);
    if (!list || !this.untaggedLists.has(list.key)) return null;
    return { key: list.key, items: list.items.length };
  }

  /**
   * Untag the file's list `key` (FileList.key), the lists nested in it
   * included, or with `untagged` false restore it: untagged, its items read
   * as paragraphs and the save replaces it with them. Restoring drops the
   * session's retags of those paragraphs, which would otherwise retag the
   * items, and returns them for an undo to put back (restoreRetags). Throws
   * for a list the save cannot find.
   */
  setFileListUntagged(key: string, untagged: boolean): Map<string, BlockRetag> {
    const list = this.fileStructure?.lists.get(key);
    if (!list?.address) throw new Error(`No editable list ${key}`);
    const dropped = new Map<string, BlockRetag>();
    this.republishList(key);
    if (untagged) {
      this.untaggedLists.add(key);
      return dropped;
    }
    this.untaggedLists.delete(key);
    for (const item of list.items) {
      const retag = this.retags.get(item);
      if (!retag) continue;
      dropped.set(item, retag);
      this.retags.delete(item);
    }
    return dropped;
  }

  private listHolding(pageIndex: number, mcid: number): FileList | null {
    const element = this.structure(pageIndex).element(mcid);
    const listOf = this.fileStructure?.listOf;
    const key =
      element && (listOf?.get(element.key) ?? listOf?.get(element.block.key));
    return key ? (this.fileStructure!.lists.get(key) ?? null) : null;
  }

  /** As republishTable, for the file's list `key`. */
  private republishList(key: string): void {
    const listOf = this.fileStructure?.listOf;
    if (!listOf) return;
    for (const [index, structure] of this.structureCache) {
      if (structure.elements.some((el) => listOf.get(el.key) === key)) {
        this.pageCache.get(index)?.bumpRevision();
      }
    }
  }

  /** As PageStructure reads the file's elements (UntaggedRole). */
  private untaggedRole(key: string): "paragraph" | "item-part" | null {
    if (this.inUntaggedTable(key)) return "paragraph";
    const listKey = this.fileStructure?.listOf.get(key);
    if (listKey === undefined || !this.untaggedLists.has(listKey)) return null;
    const list = this.fileStructure!.lists.get(listKey)!;
    if (list.items.includes(key)) return "paragraph";
    return list.itemParts.includes(key) ? "item-part" : null;
  }

  /** One edit per file list the session untagged, before any retag of what were its items. */
  private untaggedListEdits(): StructureEdit[] {
    return [...this.untaggedLists].flatMap((key) => {
      const address = this.fileStructure?.lists.get(key)?.address;
      return address
        ? [{ ...address, decorative: false, untagList: true }]
        : [];
    });
  }

  /** One edit per file table the session untagged, before any retag of what were its cells. */
  private untaggedTableEdits(): StructureEdit[] {
    return [...this.untaggedTables].flatMap((key) => {
      const address = this.fileStructure?.tables.get(key)?.address;
      return address
        ? [{ ...address, decorative: false, untagTable: true }]
        : [];
    });
  }

  /** One edit per file table with retagged cells, addressed by content its elements own. */
  private tableCellEdits(): StructureEdit[] {
    if (!this.fileStructure || this.cellTags.size === 0) return [];
    return [...this.fileStructure.tables.values()].flatMap((table) => {
      if (this.untaggedTables.has(table.key)) return [];
      const changed = table.cells.flatMap((cell) => {
        const tag = this.cellTags.get(cell.key);
        return tag ? [{ row: cell.row, col: cell.col, ...tag }] : [];
      });
      if (changed.length === 0 || !table.address) return [];
      return [{ ...table.address, decorative: false, tableCells: changed }];
    });
  }

  /** The type the session has retagged block `key` as; null when it has not. */
  retaggedAs(key: string): StructureType | null {
    const retag = this.retags.get(key)?.type;
    return retag ?? (this.untaggedRole(key) === "paragraph" ? "P" : null);
  }

  /**
   * Why the block `mcid` marks cannot be retagged as `type`, or null when it
   * can: a block of text as any type, and a figure or formula as either,
   * since only its /S changes and it may hold content other than text.
   */
  cannotRetagAs(
    pageIndex: number,
    mcid: number,
    type: StructureType | null,
  ): RetagBlocker | DescriptionBlocker | null {
    const structure = this.structure(pageIndex);
    if (isDescribableType(type) && structure.cannotDescribe(mcid) === null) {
      return null;
    }
    return structure.cannotRetag(mcid);
  }

  /**
   * Retag the block the content `mcid` marks belongs to as `type`. Null, or
   * the type it has in the file, drops the change. Throws when cannotRetagAs
   * refuses it: a retag the save cannot write would fail every later save.
   * Throws for Caption unless setCaption made the block a caption: a Caption
   * belongs inside what it captions.
   */
  setRetag(pageIndex: number, mcid: number, type: StructureType | null): void {
    const structure = this.structure(pageIndex);
    const blocker = this.cannotRetagAs(pageIndex, mcid, type);
    if (blocker) throw new Error(`MCID ${mcid} cannot be retagged: ${blocker}`);
    const block = structure.element(mcid)!.block;
    const id = this.documentBlockId(pageIndex, block.key);
    if (type === "Caption" && !this.captions.has(id)) {
      throw new Error(`MCID ${mcid} captions nothing`);
    }
    // An added element is not in the file yet: its type is just changed.
    const added = structure.addedBlockMcid(block.key);
    if (added !== null) {
      if (type !== null) structure.setAddedType(added, type);
      return;
    }
    if (type === null || type === block.type) {
      this.retags.delete(block.key);
    } else {
      // The save climbs from the element owning this to the same block.
      const address = structure.fileMcid(mcid)!;
      this.retags.set(block.key, { pageIndex, mcid: address, type });
    }
  }

  /** What the session made the block the text `mcid` marks a caption of; null when it is no such caption. */
  captionOf(pageIndex: number, mcid: number): CaptionHolder | null {
    const block = this.structure(pageIndex).block(mcid);
    if (block?.type !== "Caption") return null;
    return this.captionEntry(pageIndex, mcid);
  }

  /**
   * What the session last made the block the text `mcid` marks a caption of,
   * whatever it is tagged as now; null when it never did.
   */
  captionEntry(pageIndex: number, mcid: number): CaptionHolder | null {
    const block = this.structure(pageIndex).block(mcid);
    if (!block) return null;
    const id = this.documentBlockId(pageIndex, block.key);
    return this.captions.get(id)?.holder ?? null;
  }

  /** Put back what captionEntry read, leaving the block's type as it is. */
  setCaptionEntry(
    pageIndex: number,
    mcid: number,
    holder: CaptionHolder | null,
  ): void {
    const block = this.structure(pageIndex).block(mcid);
    if (!block) return;
    const id = this.documentBlockId(pageIndex, block.key);
    if (holder) this.captions.set(id, { pageIndex, mcid, holder });
    else this.captions.delete(id);
  }

  /**
   * True when the block the text `mcid` marks can be made a Caption: text
   * that can be retagged, standing on its own outside any table or group.
   */
  canCaption(pageIndex: number, mcid: number): boolean {
    const block = this.structure(pageIndex).block(mcid);
    return (
      !!block &&
      this.cannotRetagAs(pageIndex, mcid, "Caption") === null &&
      !this.table(pageIndex, mcid) &&
      !this.groupOf(pageIndex, mcid) &&
      this.standsFree(pageIndex, block.key)
    );
  }

  /**
   * Make the block the text `mcid` marks a Caption of the Figure or Table
   * holding the content `holder` marks, which the save moves it into. Throws
   * when canCaption refuses it, or the block holds that content, and when no
   * Figure or Table the save writes holds it.
   */
  setCaption(pageIndex: number, mcid: number, holder: CaptionHolder): void {
    const block = this.structure(pageIndex).block(mcid);
    if (!block || !this.canCaption(pageIndex, mcid)) {
      throw new Error(`MCID ${mcid} cannot be a caption`);
    }
    const target = this.captionTarget(holder);
    const held = this.structure(holder.pageIndex).block(holder.mcid);
    if (!target || held?.key === block.key) {
      throw new Error(`MCID ${holder.mcid} is in no Figure or Table`);
    }
    if (this.encloses(holder, pageIndex, mcid)) {
      throw new Error(`MCID ${mcid} is inside what it would caption`);
    }
    if (this.hasCaption(holder, { pageIndex, mcid })) {
      throw new Error(`MCID ${holder.mcid} already has a caption`);
    }
    this.captions.set(this.documentBlockId(pageIndex, block.key), {
      pageIndex,
      mcid,
      holder,
    });
    this.setRetag(pageIndex, mcid, "Caption");
  }

  /**
   * True when the Figure or Table holding the content `holder` marks already
   * has its one Caption: the file's own, or one the session made of a block
   * other than the one the text `except` marks.
   */
  hasCaption(
    holder: CaptionHolder,
    except: { pageIndex: number; mcid: number } | null,
  ): boolean {
    const id = this.holderId(holder);
    if (id === null) return false;
    if (this.fileCaptions.has(id)) return true;
    const exceptBlock =
      except && this.structure(except.pageIndex).block(except.mcid);
    const exceptId =
      except && exceptBlock
        ? this.documentBlockId(except.pageIndex, exceptBlock.key)
        : null;
    return this.sessionCaptionsOf(id).some(
      ({ blockId }) => blockId !== exceptId,
    );
  }

  /**
   * Text of the Figure or Table the block the text `mcid` marks is a Caption
   * of, the file's own Caption or the session's; null when it is none, or
   * what it captions is gone or draws nothing.
   */
  holderOfCaption(pageIndex: number, mcid: number): ContentRef | null {
    const block = this.structure(pageIndex).block(mcid);
    if (block?.type !== "Caption") return null;
    const holder = this.captionOf(pageIndex, mcid);
    if (holder) {
      if (!this.captionTarget(holder)) return null;
      return { pageIndex: holder.pageIndex, mcid: holder.mcid };
    }
    const parent = this.fileBlockParents.get(block.key);
    return parent ? this.fileElementContent(parent.key) : null;
  }

  /**
   * The text of the Caption of the Figure or Table holding the content `mcid`
   * marks, the file's own or the session's; null when it has none.
   */
  captionOfHolder(pageIndex: number, mcid: number): ContentRef | null {
    const id = this.holderId({ pageIndex, mcid });
    if (id === null) return null;
    const own = this.fileCaptions.get(id);
    if (own !== undefined) return own;
    const [session] = this.sessionCaptionsOf(id);
    return session
      ? { pageIndex: session.pageIndex, mcid: session.mcid }
      : null;
  }

  /** The session's Captions, still tagged as such, of the Figure or Table `holderId` names. */
  private sessionCaptionsOf(
    holderId: string,
  ): { blockId: string; pageIndex: number; mcid: number }[] {
    return [...this.captions].flatMap(([blockId, entry]) => {
      const block = this.structure(entry.pageIndex).block(entry.mcid);
      if (block?.type !== "Caption") return [];
      if (this.documentBlockId(entry.pageIndex, block.key) !== blockId)
        return [];
      if (this.holderId(entry.holder) !== holderId) return [];
      return [{ blockId, pageIndex: entry.pageIndex, mcid: entry.mcid }];
    });
  }

  /** Text the file's element `key` owns: a Table's cells' or a block's own; null when it draws none. */
  private fileElementContent(key: string): ContentRef | null {
    const table = this.fileStructure?.tables.get(key);
    if (table) return table.address;
    const block = this.fileStructure?.blocks.find((b) => b.key === key);
    if (!block || block.pageIndex === null || block.mcids.length === 0) {
      return null;
    }
    return { pageIndex: block.pageIndex, mcid: block.mcids[0] };
  }

  /** One identity for the Figure or Table holding the content `holder` marks; null when it is in neither. */
  private holderId({ pageIndex, mcid }: ContentRef): string | null {
    const structure = this.structure(pageIndex);
    const added = structure.addedTable(mcid);
    if (added) return `${pageIndex}/table:${added.key}`;
    const table = this.table(pageIndex, mcid);
    if (table) return table.key;
    const block = structure.block(mcid);
    if (block?.type !== "Figure") return null;
    return this.documentBlockId(pageIndex, block.key);
  }

  /**
   * True when the Figure or Table holding the content `holder` marks holds
   * the block the text `mcid` marks, deeper than a kid: the save could not
   * move it in. Only the file's elements can hold others.
   */
  encloses(holder: ContentRef, pageIndex: number, mcid: number): boolean {
    const held = this.structure(holder.pageIndex).block(holder.mcid);
    const holderKey =
      this.table(holder.pageIndex, holder.mcid)?.key ?? held?.key;
    const block = this.structure(pageIndex).block(mcid);
    const languages = this.fileStructure?.languages;
    if (!holderKey || !block || !languages) return false;
    const seen = new Set<string>();
    for (
      let at = languages.get(block.key)?.parent ?? null;
      at !== null && !seen.has(at);
      at = languages.get(at)?.parent ?? null
    ) {
      if (at === holderKey) return true;
      seen.add(at);
    }
    return false;
  }

  /**
   * One edit per block the session made a caption, moving it into what it
   * captions. A caption whose Figure or Table is gone, such as a table since
   * untagged, is saved where it stands as a paragraph (orphanedCaption).
   */
  private captionEdits(): StructureEdit[] {
    return [...this.captions].flatMap(([id, { pageIndex, mcid, holder }]) => {
      const structure = this.structure(pageIndex);
      const block = structure.block(mcid);
      if (!block || this.documentBlockId(pageIndex, block.key) !== id)
        return [];
      if (block.type !== "Caption" || structure.decorative(mcid)) return [];
      const address = this.liveAddress(pageIndex, block.key);
      const caption = this.captionTarget(holder);
      if (address === null || !caption) return [];
      return [{ pageIndex, mcid: address, decorative: false, caption }];
    });
  }

  /** True when the block the text `mcid` marks is the session's Caption of a Figure or Table since gone. */
  private orphanedCaption(pageIndex: number, mcid: number): boolean {
    const holder = this.captionOf(pageIndex, mcid);
    return holder !== null && this.captionTarget(holder) === null;
  }

  /**
   * Where the save finds the Figure or Table holding the content `holder`
   * marks; null when it is in neither, or in one the save does not write.
   */
  private captionTarget(holder: CaptionHolder): CaptionTarget | null {
    const { pageIndex, mcid, first } = holder;
    const structure = this.structure(pageIndex);
    const added = structure.addedTable(mcid);
    if (added) {
      const carried = added.table.cells
        .map((cell) => cell.mcid)
        .find(
          (cell): cell is number =>
            cell !== null && this.carried(pageIndex).has(cell),
        );
      return carried === undefined
        ? null
        : { pageIndex, mcid: carried, first, of: "Table" };
    }
    const table = this.table(pageIndex, mcid);
    if (table) {
      const address = [...this.carried(pageIndex)].find(
        (content) => this.table(pageIndex, content)?.key === table.key,
      );
      return address === undefined
        ? null
        : { pageIndex, mcid: address, first, of: "Table" };
    }
    const block = structure.block(mcid);
    if (block?.type !== "Figure" || structure.decorative(mcid)) return null;
    const address = this.liveAddress(pageIndex, block.key);
    return address === null
      ? null
      : { pageIndex, mcid: address, first, of: "Figure" };
  }

  /** The group the session put the block the text `mcid` marks in; null for none. */
  groupOf(
    pageIndex: number,
    mcid: number,
  ): { key: string; type: BlockGroupType; size: number } | null {
    const block = this.structure(pageIndex).block(mcid);
    if (!block) return null;
    const id = this.documentBlockId(pageIndex, block.key);
    for (const [key, { type, members }] of this.groups) {
      if (members.some((member) => member.key === id)) {
        return { key, type, size: members.length };
      }
    }
    return null;
  }

  /** Why the block the text `mcid` marks cannot join a group, or null when it can. */
  cannotGroup(pageIndex: number, mcid: number): GroupBlocker | null {
    const structure = this.structure(pageIndex);
    const block = structure.block(mcid);
    if (!block || structure.decorative(mcid)) return "untagged";
    if (structure.readOnly) return structure.readOnly;
    if (this.table(pageIndex, mcid)) return "in-table";
    // Before the type: "not-paragraph" alone means a retag to P lets it join.
    if (!this.standsFree(pageIndex, block.key)) return "nested";
    if (block.type !== "P") return "not-paragraph";
    return this.groupOf(pageIndex, mcid) ? "grouped" : null;
  }

  /**
   * Make the block the text `mcid` marks a member of a `type` group, placed
   * in it as `place` says (GroupMember), wrapped in its item element
   * (BLOCK_GROUP_ITEMS): the group of that type read just before or after
   * it, joining the two when it sits between them, or a new one. A list
   * joins no list numbered when it is not, or the other way (numberingKind).
   * A member already is one, placed as it is. Throws when cannotGroup
   * refuses it.
   */
  joinGroup(
    type: BlockGroupType,
    pageIndex: number,
    mcid: number,
    place: MemberPlace = TOP_LEVEL,
  ): void {
    const blocker = this.cannotGroup(pageIndex, mcid);
    if (blocker === "grouped") return;
    const block = this.structure(pageIndex).block(mcid);
    if (blocker || !block) {
      throw new Error(`MCID ${mcid} cannot be grouped: ${blocker}`);
    }
    const key = this.documentBlockId(pageIndex, block.key);
    const { before, after } = this.readingNeighbours(pageIndex, key);
    let kind = place.level === 0 ? numberingKind(place.numbering) : null;
    const joined = [before, after].flatMap((id) => {
      const found = id === null ? null : this.groupHolding(id);
      if (!found || found[1].type !== type) return [];
      if (type === "L") {
        const theirs = numberingKind(found[1].members[0].numbering);
        if (kind !== null && theirs !== kind) return [];
        kind = theirs;
      }
      return [found];
    });
    const members = [
      { pageIndex, mcid, key, ...place },
      ...joined.flatMap(([, group]) => group.members),
    ];
    for (const [old] of joined) this.groups.delete(old);
    const ordered = this.inReadingOrder(
      members.filter((m, i) => members.findIndex((n) => n.key === m.key) === i),
    );
    this.groups.set(ordered[0].key, { type, members: ordered });
    this.republishGroup(ordered);
  }

  /**
   * Take the block the text `mcid` marks out of its group, which splits in
   * two where the block stood between members.
   */
  leaveGroup(pageIndex: number, mcid: number): void {
    const block = this.structure(pageIndex).block(mcid);
    const key = block && this.documentBlockId(pageIndex, block.key);
    const found = key ? this.groupHolding(key) : null;
    if (!key || !found) return;
    const [groupKey, { type, members }] = found;
    const at = members.findIndex((member) => member.key === key);
    this.groups.delete(groupKey);
    for (const part of [members.slice(0, at), members.slice(at + 1)]) {
      if (part.length > 0)
        this.groups.set(part[0].key, { type, members: part });
    }
    this.republishGroup(members);
  }

  /**
   * The page's tagged content unit by unit, in the order a screen reader
   * reads it: the file's tree order with the session's tags applied, then
   * any order the session set. Null when the page is not read or its tags
   * cannot be edited.
   */
  readingOrder(pageIndex: number): ReadingUnit[] | null {
    const page = this.pageCache.get(pageIndex);
    if (!page?.loaded || !this.fileReadingOrder) return null;
    const structure = this.structure(pageIndex);
    if (structure.readOnly) return null;
    const units = this.treeReadingOrder(pageIndex, page, structure);
    const keys = this.readingOrders.get(pageIndex);
    return keys ? inSessionOrder(units, keys) : units;
  }

  /** False when only PDFium's view of the tags is available, so no page's reading order can be read or set. */
  canSetReadingOrder(): boolean {
    return this.fileReadingOrder !== null;
  }

  /** Whether the page's content has been read (see readingOrder). */
  pageRead(pageIndex: number): boolean {
    return this.pageCache.get(pageIndex)?.loaded ?? false;
  }

  /**
   * Read the page's units in the order of `keys` (ReadingUnit.key); null
   * leaves them in the order the tree gives them.
   */
  setReadingOrder(pageIndex: number, keys: readonly string[] | null): void {
    if (keys) this.readingOrders.set(pageIndex, [...keys]);
    else this.readingOrders.delete(pageIndex);
    this.pageCache.get(pageIndex)?.bumpRevision();
  }

  /**
   * The keys of the page's units (readingOrder) in the order their content
   * reads on the page, in the direction most of its text is written in
   * (layoutOrder), as far as the save can write it (inSessionOrder). Null
   * as for readingOrder.
   */
  layoutReadingOrder(pageIndex: number): string[] | null {
    const units = this.readingOrder(pageIndex);
    const page = this.pageCache.get(pageIndex);
    if (!units || !page) return null;
    const boxes = new Map<number, DisplayBox[]>();
    for (const { mcid, bounds } of taggedContentInReadingOrder(page)) {
      boxes.set(mcid, [...(boxes.get(mcid) ?? []), displayBox(page, bounds)]);
    }
    const fields = this.structure(pageIndex).formFields.all();
    const fieldBox = (index: number) =>
      fields
        .filter((widget) => widget.position === index)
        .map((widget) => displayBox(page, widget.rect));
    const layout = layoutOrder(
      units.map(({ key, mcids, widgets }) => ({
        key,
        boxes: [
          ...mcids.flatMap((mcid) => boxes.get(mcid) ?? []),
          ...widgets.flatMap(fieldBox),
        ],
      })),
      textDirection(page.runs.map((run) => run.text)),
      pageRules(page),
    );
    return inSessionOrder(units, layout).map((unit) => unit.key);
  }

  /**
   * What the save places new content read after `mcid` beside
   * (FileBlock.placement): content read after either of two cells of one
   * table lands after the table. Null for content no element holds.
   */
  placementKey(pageIndex: number, mcid: number): string | null {
    const structure = this.structure(pageIndex);
    const block = structure.block(mcid);
    if (!block) return null;
    if (structure.addedBlockMcid(block.key) !== null) {
      return this.documentBlockId(pageIndex, block.key);
    }
    return this.fileBlockPlacements.get(block.key) ?? block.key;
  }

  /** The order the session set for the page, for setReadingOrder to put back; null for none. */
  sessionReadingOrder(pageIndex: number): readonly string[] | null {
    return this.readingOrders.get(pageIndex) ?? null;
  }

  /** As readingOrder, before any order the session set. */
  private treeReadingOrder(
    pageIndex: number,
    page: Page,
    structure: PageStructure,
  ): ReadingUnit[] {
    const content = taggedContentInReadingOrder(page).map(({ mcid }) => mcid);
    const units = new Map<string, BlockUnit>();
    for (const mcid of content) {
      const unit = this.blockUnit(pageIndex, structure, mcid);
      if (!unit) continue;
      const known = units.get(unit.key);
      if (known) known.mcids.push(mcid);
      else units.set(unit.key, { ...unit, mcids: [mcid], widgets: [] });
    }
    for (const widget of structure.formFields.all()) {
      const unit = widget.holder && this.fileBlockUnit(widget.holder);
      if (!unit) continue;
      const known = units.get(unit.key);
      if (known) known.widgets.push(widget.position);
      else {
        units.set(unit.key, { ...unit, mcids: [], widgets: [widget.position] });
      }
    }
    const position = new Map(content.map((mcid, index) => [mcid, index]));
    const placed = this.placeBlockUnits(pageIndex, structure, units, position);
    const merged = this.mergeGroupsAndCaptions(pageIndex, placed);
    for (const unit of merged) {
      unit.mcids.sort((a, b) => position.get(a)! - position.get(b)!);
    }
    return merged;
  }

  /**
   * The unit the content `mcid` belongs to, before the session's groups
   * and captions: a table the session added, an element it added or split
   * off another, or the file's unit (FileReadingOrder.unitOf), where a cell
   * or item of a table or list the session untagged stands alone. Null for
   * content no element holds, or marked decorative.
   */
  private blockUnit(
    pageIndex: number,
    structure: PageStructure,
    mcid: number,
  ): UnitIdentity | null {
    const block = structure.block(mcid);
    if (!block || structure.decorative(mcid)) return null;
    const table = structure.addedTable(mcid);
    if (table) {
      const key = `${pageIndex}/table/${table.key}`;
      return { key, role: "Table", type: "Table", movable: true, tree: null };
    }
    const added = structure.addedBlockMcid(block.key);
    if (added !== null) {
      const key = this.documentBlockId(pageIndex, block.key);
      const own = { ...block, key, movable: true, tree: null };
      const cut = structure.cutElements().find((c) => c.mcid === added);
      const owner =
        cut && this.blockUnit(pageIndex, structure, cut.cut.from[0]);
      const ownerBlock = cut && structure.block(cut.cut.from[0]);
      // Split off a block inside a table or list, it stays there.
      const inside =
        owner &&
        ownerBlock &&
        owner.key !== this.documentBlockId(pageIndex, ownerBlock.key);
      return inside ? owner : own;
    }
    return this.fileBlockUnit(block.key);
  }

  private fileBlockUnit(key: string): UnitIdentity | null {
    const order = this.fileReadingOrder!;
    if (this.untaggedTables.size > 0 || this.untaggedLists.size > 0) {
      for (
        let at: string | undefined = key;
        at !== undefined;
        at = this.fileBlockParents.get(at)?.key
      ) {
        if (this.untaggedRole(at) !== "paragraph") continue;
        const tree = order.position(at);
        return { key: at, role: "P", type: "P", movable: true, tree };
      }
    }
    const unit = order.unitOf(key);
    const role = unit === null ? null : order.role(unit);
    if (unit === null || !role) return null;
    const type = this.retaggedAs(unit) ?? role.type;
    return {
      key: unit,
      role: type ?? role.role,
      type,
      movable: order.movable(unit),
      tree: order.position(unit),
    };
  }

  /**
   * `units` in reading order: the file's as its tree reads them, each the
   * session added after the content it reads after as the save places it
   * (addedElementEdits), and each block split off another just after it, or
   * just before it when it was its start. `position` is each MCID's place
   * in the page's content.
   */
  private placeBlockUnits(
    pageIndex: number,
    structure: PageStructure,
    units: ReadonlyMap<string, BlockUnit>,
    position: ReadonlyMap<number, number>,
  ): BlockUnit[] {
    const ordered = [...units.values()]
      .filter((unit) => unit.tree !== null)
      .sort((a, b) => a.tree! - b.tree!);
    const keyOf = (mcid: number | null) =>
      mcid === null
        ? null
        : (this.blockUnit(pageIndex, structure, mcid)?.key ?? null);
    const place = (mcid: number, anchor: number | null, before = false) => {
      const unit = units.get(keyOf(mcid) ?? "");
      if (!unit || ordered.includes(unit)) return;
      const beside = ordered.findIndex((u) => u.key === keyOf(anchor));
      ordered.splice(before ? Math.max(beside, 0) : beside + 1, 0, unit);
    };
    for (const edit of this.addedElementEdits(pageIndex, structure)) {
      place(edit.mcid, edit.newElement!.after);
    }
    for (const { mcid, cut } of structure.cutElements()) {
      // The save puts a block cut from the start of another before it.
      const owner = units.get(keyOf(cut.from[0]) ?? "");
      const at = position.get(mcid);
      const first =
        owner !== undefined &&
        at !== undefined &&
        owner.mcids.every((m) => (position.get(m) ?? -1) > at);
      place(mcid, cut.from[0], first);
    }
    for (const unit of units.values()) {
      if (!ordered.includes(unit)) ordered.push(unit);
    }
    return ordered;
  }

  /**
   * `units` with the blocks the session grouped read as their group, where
   * the first of them stood, and each block it made a caption read as part
   * of what it captions.
   */
  private mergeGroupsAndCaptions(
    pageIndex: number,
    units: readonly BlockUnit[],
  ): ReadingUnit[] {
    const merged = new Map<string, ReadingUnit>();
    const captions: { holder: CaptionHolder; unit: BlockUnit }[] = [];
    for (const unit of units) {
      const first = unit.mcids.at(0);
      const holder =
        first === undefined ? null : this.captionOf(pageIndex, first);
      if (holder) {
        captions.push({ holder, unit });
        continue;
      }
      const group = first === undefined ? null : this.groupOf(pageIndex, first);
      const key = group ? `group:${group.key}` : unit.key;
      const known = merged.get(key);
      if (known) {
        known.mcids.push(...unit.mcids);
        known.widgets.push(...unit.widgets);
      } else if (group) {
        const { type } = group;
        merged.set(key, readingUnit({ ...unit, key, role: type, type }));
      } else merged.set(key, readingUnit(unit));
    }
    for (const { holder, unit } of captions) {
      const target =
        holder.pageIndex === pageIndex
          ? units.find((u) => u.mcids.includes(holder.mcid))
          : undefined;
      const into = target && merged.get(target.key);
      if (into) {
        into.mcids.push(...unit.mcids);
        into.widgets.push(...unit.widgets);
      } else merged.set(unit.key, readingUnit(unit));
    }
    return [...merged.values()];
  }

  /**
   * One edit per page the session set an order for, naming each unit by
   * content it owns on the page, or else by a form field it holds there.
   */
  private readingOrderEdits(): StructureEdit[] {
    return [...this.readingOrders.keys()].flatMap((pageIndex) => {
      const fields = this.structure(pageIndex).formFields.all();
      const order = (this.readingOrder(pageIndex) ?? []).flatMap(
        ({ mcids, widgets }): UnitRef[] => {
          if (mcids.length > 0) return [{ mcid: mcids[0] }];
          const widget = fields.find((w) => w.position === widgets[0]);
          return widget ? [{ annotation: widget.annotation }] : [];
        },
      );
      // An edit is addressed by an MCID, which a page of fields alone lacks.
      const first = order.find((ref): ref is McidRef => "mcid" in ref);
      if (!first) return [];
      return [{ pageIndex, mcid: first.mcid, decorative: false, order }];
    });
  }

  /** Every group the session makes, for restoreGroups to put back. */
  groupState(): ReadonlyMap<string, SessionGroup> {
    return new Map(this.groups);
  }

  restoreGroups(state: ReadonlyMap<string, SessionGroup>): void {
    const touched = [...this.groups.values(), ...state.values()].flatMap(
      (group) => group.members,
    );
    this.groups.clear();
    for (const [key, group] of state) this.groups.set(key, group);
    this.republishGroup(touched);
  }

  private groupHolding(id: string): [string, SessionGroup] | null {
    for (const entry of this.groups) {
      if (entry[1].members.some((member) => member.key === id)) return entry;
    }
    return null;
  }

  /**
   * The blocks read just before and after block `id` (documentBlockId): on
   * its page, or at the end of the page before or start of the page after
   * when those are read. Null for none.
   */
  private readingNeighbours(
    pageIndex: number,
    id: string,
  ): { before: string | null; after: string | null } {
    const order = this.blocksInReadingOrder(pageIndex);
    const at = order.indexOf(id);
    if (at < 0) return { before: null, after: null };
    const previous = this.pageCache.has(pageIndex - 1)
      ? this.blocksInReadingOrder(pageIndex - 1)
      : [];
    const next = this.pageCache.has(pageIndex + 1)
      ? this.blocksInReadingOrder(pageIndex + 1)
      : [];
    return {
      before: (at > 0 ? order[at - 1] : previous.at(-1)) ?? null,
      after: (at < order.length - 1 ? order[at + 1] : next[0]) ?? null,
    };
  }

  /** The page's tagged blocks as it shows them, each once, by documentBlockId. */
  private blocksInReadingOrder(pageIndex: number): string[] {
    const page = this.pageCache.get(pageIndex);
    const structure = this.structure(pageIndex);
    const ids: string[] = [];
    for (const { mcid } of page ? taggedContentInReadingOrder(page) : []) {
      const block = structure.block(mcid);
      if (!block || structure.decorative(mcid)) continue;
      const id = this.documentBlockId(pageIndex, block.key);
      if (ids.at(-1) !== id) ids.push(id);
    }
    return ids;
  }

  private republishGroup(members: readonly GroupMember[]): void {
    for (const pageIndex of new Set(members.map((m) => m.pageIndex))) {
      this.pageCache.get(pageIndex)?.bumpRevision();
    }
  }

  private inReadingOrder(members: readonly GroupMember[]): GroupMember[] {
    const positions = new Map<number, Map<number, number>>();
    const position = ({ pageIndex, mcid }: GroupMember) => {
      let onPage = positions.get(pageIndex);
      if (!onPage) {
        onPage = new Map();
        const page = this.pageCache.get(pageIndex);
        const content = page ? taggedContentInReadingOrder(page) : [];
        for (const [index, c] of content.entries()) {
          if (!onPage.has(c.mcid)) onPage.set(c.mcid, index);
        }
        positions.set(pageIndex, onPage);
      }
      return onPage.get(mcid) ?? Infinity;
    };
    return [...members].sort(
      (a, b) => a.pageIndex - b.pageIndex || position(a) - position(b),
    );
  }

  /**
   * One edit per group, its members as the save finds them. A member since
   * made decorative, or whose text was deleted, is left out, and those
   * nested in it move up to take its place.
   */
  private groupEdits(): StructureEdit[] {
    return [...this.groups.values()].flatMap(
      ({ type, members }): StructureEdit[] => {
        const found = nestable(
          members,
          ({ pageIndex, mcid, key, level, numbering }) => {
            const structure = this.structure(pageIndex);
            const block = structure.block(mcid);
            if (!block || this.documentBlockId(pageIndex, block.key) !== key) {
              return null;
            }
            if (structure.decorative(mcid)) return null;
            const address = this.liveAddress(pageIndex, block.key);
            return address === null
              ? null
              : { pageIndex, mcid: address, level, numbering };
          },
        );
        const [first] = found;
        if (!first) return [];
        const at = { pageIndex: first.pageIndex, mcid: first.mcid };
        if (type === "L") {
          return [{ ...at, decorative: false, list: { items: found } }];
        }
        const group = {
          type,
          item: BLOCK_GROUP_ITEMS[type],
          members: found.map(({ pageIndex, mcid }) => ({ pageIndex, mcid })),
        };
        return [{ ...at, decorative: false, group }];
      },
    );
  }

  /**
   * True when block `key` is a kid of an element that only groups blocks, or
   * of none, so moving it leaves nothing broken: not a paragraph inside a list
   * item, contents entry or caption. A block the session added is placed
   * beside its neighbours, so it stands free.
   */
  private standsFree(pageIndex: number, key: string): boolean {
    if (this.structure(pageIndex).addedBlockMcid(key) !== null) return true;
    const parent = this.fileBlockParents.get(key);
    if (parent === undefined) return false;
    return (
      parent === null ||
      (parent.type !== null && BLOCK_CONTAINER_TYPES.has(parent.type))
    );
  }

  /**
   * One identity for block `key` on page `pageIndex` across the document. A
   * file block's key is already unique to the file; a block the session added
   * is keyed by its MCID, which other pages reuse, so it is scoped to its page.
   */
  documentBlockId(pageIndex: number, key: string): string {
    return this.structure(pageIndex).addedBlockMcid(key) === null
      ? key
      : `${pageIndex}/${key}`;
  }

  /**
   * An MCID the save finds block `key` by once the cuts are written: content
   * of the block still drawn on the page. A cut can take the block's first
   * MCID, and a block cut from another is found by its own, not its owner's.
   * Null when none of its content is drawn there.
   */
  private liveAddress(pageIndex: number, key: string): number | null {
    const structure = this.structure(pageIndex);
    for (const mcid of this.carried(pageIndex)) {
      if (structure.block(mcid)?.key === key) return mcid;
    }
    return null;
  }

  /** The MCIDs page `pageIndex` still draws, read once per structureEdits call. */
  private carried(pageIndex: number): ReadonlySet<number> {
    const cached = this.carriedCache?.get(pageIndex);
    if (cached) return cached;
    const page = this.pageCache.get(pageIndex);
    const read = page
      ? carriedMcids(this.module, page.pagePtr)
      : new Set<number>();
    this.carriedCache?.set(pageIndex, read);
    return read;
  }

  private blockDescription(key: string): string | null | undefined {
    const edit = this.blockAlts.get(key);
    return edit ? edit.alt : this.fileBlockAlts.get(key);
  }

  /**
   * Set or, with null, remove the description of the block the content
   * `mcid` marks belongs to, on every page it spans. Throws when no element
   * owns `mcid`. Whether the block can take one is the caller's to check
   * (cannotDescribe): a retag clears the description of a block it has just
   * made a paragraph.
   */
  setDescription(pageIndex: number, mcid: number, alt: string | null): void {
    const structure = this.structure(pageIndex);
    const block = structure.block(mcid);
    if (!block) throw new Error(`No structure element owns MCID ${mcid}`);
    const added = structure.addedBlockMcid(block.key);
    if (added !== null) {
      structure.setAlt(added, alt);
      return;
    }
    if (alt === (this.fileBlockAlts.get(block.key) ?? null)) {
      this.blockAlts.delete(block.key);
    } else {
      // The save climbs from the element owning this to the same block.
      const address = structure.fileMcid(mcid)!;
      this.blockAlts.set(block.key, { pageIndex, mcid: address, alt });
    }
    this.republishPagesHolding(block.key, pageIndex);
  }

  /**
   * Bumps every other read page showing block `key`, so its snapshot, and the
   * badges drawn from it, follow a change made through `pageIndex`.
   */
  private republishPagesHolding(key: string, pageIndex: number): void {
    for (const [index, structure] of this.structureCache) {
      if (index !== pageIndex && structure.holdsBlock(key)) {
        this.pageCache.get(index)?.bumpRevision();
      }
    }
  }

  /** The language the document is read in, as the session has it; null when unknown. */
  documentLanguage(): string | null {
    return this.documentLangEdit === undefined
      ? this.fileDocumentLang
      : this.documentLangEdit;
  }

  /** Why the save cannot write the document's language, or null when it can. */
  cannotSetDocumentLanguage(): ReadOnlyReason | null {
    return this.encrypted() ? "encrypted" : null;
  }

  /** Set or, with null, remove the document's language. Throws when cannotSetDocumentLanguage refuses it. */
  setDocumentLanguage(lang: string | null): void {
    const blocker = this.cannotSetDocumentLanguage();
    if (blocker) throw new Error(`The document language is ${blocker}`);
    this.documentLangEdit = lang === this.fileDocumentLang ? undefined : lang;
  }

  /** The unsaved document language, for the save; undefined when unchanged. */
  documentLanguageEdit(): string | null | undefined {
    return this.documentLangEdit;
  }

  /**
   * Every language the document is read in as the session has it: its own
   * and each element's. An element's from the file is left out once the
   * session changes it; one PDFium alone reads is left out unless set here.
   */
  languagesInUse(): string[] {
    const edited = new Map<string, string | null>();
    for (const structure of this.structureCache.values()) {
      for (const [key, lang] of structure.ownLangEdits()) edited.set(key, lang);
    }
    for (const [key, { lang }] of this.blockLangs) edited.set(key, lang);
    const fromFile = [...(this.fileStructure?.languages ?? [])].map(
      ([key, { lang }]) => (edited.has(key) ? null : lang),
    );
    return [
      ...new Set(
        [this.documentLanguage(), ...fromFile, ...edited.values()].filter(
          (lang): lang is string => lang !== null,
        ),
      ),
    ];
  }

  /**
   * The language of the block the text `mcid` marks belongs to; null when no
   * element owns it.
   */
  textLanguage(pageIndex: number, mcid: number): TextLanguage | null {
    const block = this.structure(pageIndex).block(mcid);
    if (!block) return null;
    const structure = this.structure(pageIndex);
    // An added block's parent is chosen by the save, so it is read as the
    // document's.
    if (structure.addedBlockMcid(block.key) !== null) {
      return {
        own: structure.ownLang(block.key),
        inherited: this.documentLanguage(),
      };
    }
    const file = this.fileStructure?.languages.get(block.key);
    const edit = this.blockLangs.get(block.key);
    return {
      own: edit ? edit.lang : (file?.lang ?? null),
      inherited: this.inheritedLanguage(
        pageIndex,
        block.key,
        this.documentLanguage(),
      ),
    };
  }

  /**
   * The language of element `key`, one marking part of the text `mcid`
   * marks, read inside that text's block. Throws when the page has no such
   * element.
   */
  innerLanguage(pageIndex: number, mcid: number, key: string): TextLanguage {
    const block = this.textLanguage(pageIndex, mcid);
    return {
      own: this.structure(pageIndex).ownLang(key),
      inherited: this.inheritedLanguage(
        pageIndex,
        key,
        block ? effectiveLanguage(block) : this.documentLanguage(),
      ),
    };
  }

  private inheritedLanguage(
    pageIndex: number,
    key: string,
    fallback: string | null,
  ): string | null {
    const languages = this.fileStructure?.languages;
    const element = languages?.get(key);
    if (!languages || !element) return fallback;
    const edits = this.structure(pageIndex).ownLangEdits();
    const seen = new Set([key]);
    let parent = element.parent;
    while (parent !== null && !seen.has(parent)) {
      seen.add(parent);
      const ancestor = languages.get(parent);
      if (!ancestor) break;
      const lang = this.editedLanguage(parent, edits, ancestor.lang);
      if (lang !== null) return lang;
      parent = ancestor.parent;
    }
    return this.documentLanguage();
  }

  private editedLanguage(
    key: string,
    edits: ReadonlyMap<string, string | null>,
    saved: string | null,
  ): string | null {
    const blockEdit = this.blockLangs.get(key);
    if (blockEdit) return blockEdit.lang;
    if (edits.has(key)) return edits.get(key)!;
    return saved;
  }

  /**
   * Set or, with null, remove the /Lang of the block the text `mcid` marks
   * belongs to. Throws when cannotRetag refuses the block, or the page's
   * save cannot write it.
   */
  setTextLanguage(pageIndex: number, mcid: number, lang: string | null): void {
    const structure = this.structure(pageIndex);
    const blocker = structure.cannotSetLanguage(mcid);
    if (blocker) {
      throw new Error(`MCID ${mcid} cannot take a language: ${blocker}`);
    }
    const block = structure.block(mcid)!;
    if (structure.addedBlockMcid(block.key) !== null) {
      structure.setOwnLang(block.key, lang);
      return;
    }
    const fileLang = this.fileStructure?.languages.get(block.key)?.lang ?? null;
    if (lang === fileLang) {
      this.blockLangs.delete(block.key);
    } else {
      // The save climbs from the element owning this to the same block.
      const address = structure.fileMcid(mcid)!;
      this.blockLangs.set(block.key, { pageIndex, mcid: address, lang });
    }
  }

  /**
   * True when the catalog marks the file as tagged (ISO 32000-1 14.7.1), or
   * the save can write tags into it, creating its structure tree if need be.
   * Not a promise that tags can be edited: an encrypted tagged file is true
   * here and read-only in its PageStructure, which decides that.
   */
  treatAsTagged(): boolean {
    if (this.fileStructure) return true;
    try {
      return this.module.FPDFCatalog_IsTagged(this.docPtr);
    } catch {
      return false;
    }
  }

  /**
   * Whether the saved file declares itself tagged (/MarkInfo /Marked). Kept
   * apart from the tags themselves so unfinished tags do not claim the file is
   * tagged, which readers that honour the flag would then read by.
   */
  markedTagged(): boolean {
    return this.marked;
  }

  /** False when the file cannot be parsed or is encrypted: the flag is fixed. */
  canSetMarkedTagged(): boolean {
    return this.fileStructure !== null;
  }

  /** Throws when canSetMarkedTagged() is false. */
  setMarkedTagged(marked: boolean): void {
    if (!this.canSetMarkedTagged()) {
      throw new Error("this file's tagged flag can't be changed");
    }
    this.marked = marked;
  }

  /** True when the save must write /MarkInfo /Marked. */
  markedTaggedChanged(): boolean {
    return (
      this.fileStructure !== null && this.marked !== this.fileStructure.marked
    );
  }

  /** The PDF/UA part the saved file will declare (ISO 14289 clause 5); null for none. */
  conformanceClaim(): number | null {
    return this.claimEdit === undefined
      ? (this.fileClaim?.part ?? null)
      : this.claimEdit;
  }

  /** False when the save cannot write the claim: the file was too large to keep, is encrypted, or has metadata that cannot be read. */
  canSetConformanceClaim(): boolean {
    return this.fileClaim?.writable ?? false;
  }

  /**
   * Declare `part`, withdraw the claim with null, or with undefined go back to
   * the file's own claim. Throws when canSetConformanceClaim() is false.
   */
  setConformanceClaim(part: PdfUaPart | null | undefined): void {
    if (!this.canSetConformanceClaim()) {
      throw new Error("this file's PDF/UA claim can't be changed");
    }
    this.claimEdit = part === (this.fileClaim?.part ?? null) ? undefined : part;
  }

  /** The claim the save must write; undefined when unchanged. */
  conformanceClaimEdit(): PdfUaPart | null | undefined {
    return this.claimEdit;
  }

  /** The document's title as the session has it; null when it has none. */
  documentTitle(): string | null {
    return this.titleEdit ?? this.fileTitle();
  }

  /**
   * True when the saved file will carry the title both where PDF/UA checks for
   * it (XMP) and where older readers look (Info), with /DisplayDocTitle on.
   */
  documentTitleComplete(): boolean {
    if (this.titleEdit !== undefined) return true;
    const title = this.fileTitle();
    return title !== null && this.fileHasTitle(title);
  }

  /**
   * The file's own title when a save must still write it to XMP or Info, or
   * turn /DisplayDocTitle on; undefined when it has none, has it everywhere
   * already, or cannot be written.
   */
  unsyncedDocumentTitle(): string | undefined {
    const title = this.fileTitle();
    if (title === null || !this.canSetDocumentTitle()) return undefined;
    return this.fileHasTitle(title) ? undefined : title;
  }

  /** False when the save cannot write the title: the file was too large to keep, is encrypted, or has metadata or an Info dictionary that cannot be read. */
  canSetDocumentTitle(): boolean {
    return this.fileTitleSettings?.writable ?? false;
  }

  /**
   * Title the document `title` and have readers show it, or with undefined go
   * back to the file's own. Throws when canSetDocumentTitle() is false.
   */
  setDocumentTitle(title: string | undefined): void {
    if (!this.canSetDocumentTitle()) {
      throw new Error("this file's title can't be changed");
    }
    this.titleEdit =
      title !== undefined && this.fileHasTitle(title) ? undefined : title;
  }

  /** The title the save must write, with /DisplayDocTitle; undefined when unchanged. */
  documentTitleEdit(): string | undefined {
    return this.titleEdit;
  }

  /** True when every page of the saved file will tab through its annotations in structure order (/Tabs /S). */
  tabOrderFollowsStructure(): boolean {
    return this.tabOrderEdit || (this.fileTabOrder?.followsStructure ?? false);
  }

  /** False when the save cannot write /Tabs: the file was too large to keep, is encrypted, or its pages cannot be read. */
  canSetStructureTabOrder(): boolean {
    return this.fileTabOrder?.writable ?? false;
  }

  /**
   * Have the save set /Tabs /S on every page, or with false leave each page's
   * own. Throws when canSetStructureTabOrder() is false.
   */
  setStructureTabOrder(on: boolean): void {
    if (!this.canSetStructureTabOrder()) {
      throw new Error("this file's tab order can't be changed");
    }
    this.tabOrderEdit = on && !this.fileTabOrder?.followsStructure;
  }

  /** True when the save must set /Tabs /S on every page. */
  structureTabOrderChanged(): boolean {
    return this.tabOrderEdit;
  }

  // XMP before Info: ISO 32000-2 deprecates the Info dictionary in its favour.
  private fileTitle(): string | null {
    return this.fileTitleSettings?.xmpTitle ?? this.fileInfoTitle;
  }

  private fileHasTitle(title: string): boolean {
    const settings = this.fileTitleSettings;
    return (
      !!settings?.displayed &&
      settings.xmpTitle === title &&
      this.fileInfoTitle === title
    );
  }

  /** True when the saved file will have a structure tree, the file's own or one the save creates. */
  hasStructureTree(): boolean {
    if (this.fileStructure?.hasTree) return true;
    return (
      this.structureEdits().some((edit) => edit.newElement) ||
      this.annotationEdits().some((edit) => edit.newElement)
    );
  }

  private encrypted(): boolean {
    try {
      // -1 when the file has no security handler.
      return this.module.FPDF_GetSecurityHandlerRevision(this.docPtr) >= 0;
    } catch {
      return false;
    }
  }

  /** Every unsaved structure edit, in the form the save pass takes. */
  structureEdits(): StructureEdit[] {
    this.carriedCache = new Map();
    try {
      return this.collectStructureEdits().map((edit) =>
        this.orphanedCaption(edit.pageIndex, edit.mcid)
          ? withoutCaptionType(edit)
          : edit,
      );
    } finally {
      this.carriedCache = null;
    }
  }

  private collectStructureEdits(): StructureEdit[] {
    const retags = [...this.retags.values()].map(
      ({ pageIndex, mcid, type }) => ({
        pageIndex,
        mcid,
        type,
        decorative: false,
      }),
    );
    const blockLangs = [...this.blockLangs.values()].map(
      ({ pageIndex, mcid, lang }) => ({
        pageIndex,
        mcid,
        blockLang: lang,
        decorative: false,
      }),
    );
    const blockAlts = [...this.blockAlts.values()].map(
      ({ pageIndex, mcid, alt }) => ({
        pageIndex,
        mcid,
        blockAlt: alt,
        decorative: false,
      }),
    );
    return [
      ...this.untaggedTableEdits(),
      ...this.untaggedListEdits(),
      ...this.tableCellEdits(),
      ...[...this.structureCache].flatMap(([pageIndex, structure]) => [
        ...structure.pendingEdits().map((edit) => ({ pageIndex, ...edit })),
        ...structure.innerEdits().map(({ mcid, type }) => ({
          pageIndex,
          mcid,
          ownType: type,
          decorative: false,
        })),
        ...structure.langEdits().map(({ mcid, lang }) => ({
          pageIndex,
          mcid,
          lang,
          decorative: false,
        })),
        ...this.addedElementEdits(pageIndex, structure),
        ...this.cutEdits(pageIndex, structure),
      ]),
      ...retags,
      ...blockLangs,
      ...blockAlts,
      ...this.captionEdits(),
      ...this.groupEdits(),
      ...this.readingOrderEdits(),
    ];
  }

  /** Every unsaved change to a link, form field or comment annotation, in the form the save pass takes. */
  annotationEdits(): AnnotationEdit[] {
    const namedFields = new Set<number>();
    return [...this.structureCache].flatMap(([pageIndex, structure]) => [
      ...this.linkEdits(pageIndex, structure),
      ...this.formFieldEdits(pageIndex, structure, namedFields),
      ...this.commentEdits(pageIndex, structure),
    ]);
  }

  /**
   * A link whose holder's text is no longer on the page is left unheld, as
   * the save drops a session element with no text (cutEdits,
   * addedElementEdits).
   */
  private linkEdits(
    pageIndex: number,
    structure: PageStructure,
  ): AnnotationEdit[] {
    const page = this.pageCache.get(pageIndex);
    const carried = page && carriedMcids(this.module, page.pagePtr);
    return structure.linkEdits().flatMap(({ mcid, ...edit }) => {
      const held = mcid !== undefined && (!carried || carried.has(mcid));
      if (!held && edit.contents === undefined) return [];
      return [{ pageIndex, ...edit, ...(held && { mcid }) }];
    });
  }

  /**
   * A new Form reads where fieldAnchor places it on the page as the save
   * finds it. A field's /TU goes through the first of its widgets only;
   * `namedFields` collects the fields named so far.
   */
  private formFieldEdits(
    pageIndex: number,
    structure: PageStructure,
    namedFields: Set<number>,
  ): AnnotationEdit[] {
    const page = this.pageCache.get(pageIndex);
    return structure.formFields
      .edits()
      .flatMap(({ widget, newForm, tooltip }) => {
        const names = tooltip !== undefined && !namedFields.has(widget.field);
        if (names) namedFields.add(widget.field);
        if (!newForm && !names) return [];
        return [
          {
            pageIndex,
            annotation: widget.annotation,
            ...(names && { tooltip }),
            ...(newForm && {
              newElement: {
                type: "Form" as const,
                after: page ? fieldAnchor(page, widget) : null,
              },
            }),
          },
        ];
      });
  }

  /**
   * A new Annot reads after the tagged content before the comment on the
   * page as the save finds it. A popup's edit follows its comment's, whose
   * element it may join.
   */
  private commentEdits(
    pageIndex: number,
    structure: PageStructure,
  ): AnnotationEdit[] {
    const page = this.pageCache.get(pageIndex) ?? null;
    return structure.comments.edits().flatMap((edit) => {
      const popup = popupEdit(pageIndex, edit);
      const comment = commentEdit(pageIndex, page, edit);
      return [...(comment ? [comment] : []), ...(popup ? [popup] : [])];
    });
  }

  /**
   * The page's added elements, each after the added element it reads after,
   * so it finds that already in the tree. Text cut from an element stands
   * for it, which keeps one whose text was all cut out. An element whose
   * content was deleted is left out: there is nothing left for it to tag.
   */
  private addedElementEdits(
    pageIndex: number,
    structure: PageStructure,
  ): StructureEdit[] {
    const page = this.pageCache.get(pageIndex);
    const added = new Map(
      structure.addedElements().map((element) => [element.mcid, element]),
    );
    if (!page || (added.size === 0 && structure.addedTables().size === 0)) {
      return [];
    }
    const content = taggedContentInReadingOrder(page);
    const carried = new Set(content.map(({ mcid }) => mcid));
    // The save writes a cut from an added element after every added element,
    // so content is placed beside the element its text was cut from.
    const owners = addedOwners(added, structure.cutElements());
    const tables = carriedTables(structure.addedTables(), carried, owners);
    const ownerOf = (mcid: number) => owners.get(mcid) ?? mcid;
    const present = new Set(content.map(({ mcid }) => ownerOf(mcid)));
    const edits = new Map<number, StructureEdit>();
    for (const item of content) {
      const owner = ownerOf(item.mcid);
      const preceding = () => {
        const mcid = precedingTaggedMcid(page, item);
        return mcid === null ? null : ownerOf(mcid);
      };
      const table = tables.get(owner);
      if (table) {
        tables.delete(owner);
        edits.set(owner, {
          pageIndex,
          mcid: owner,
          decorative: false,
          newElement: { type: "Table", after: preceding(), table },
        });
        continue;
      }
      const element = added.get(owner);
      if (!element) continue;
      added.delete(element.mcid);
      const { follows } = element;
      const after =
        follows === null || (follows !== undefined && present.has(follows))
          ? follows
          : preceding();
      edits.set(element.mcid, {
        pageIndex,
        mcid: element.mcid,
        alt: element.alt,
        lang: element.lang,
        decorative: false,
        newElement: { type: element.type, after },
      });
    }
    return anchorsFirst(edits);
  }

  /**
   * The page's cuts, in the order made. One whose text was since deleted is
   * left out, and a part before or after it that was deleted is not kept.
   */
  private cutEdits(
    pageIndex: number,
    structure: PageStructure,
  ): StructureEdit[] {
    const page = this.pageCache.get(pageIndex);
    const cuts = structure.cutElements();
    if (!page || cuts.length === 0) return [];
    const carried = carriedMcids(this.module, page.pagePtr);
    return cuts.flatMap(({ mcid, type, alt, lang, cut }) => {
      if (!carried.has(mcid)) return [];
      const kept = (part: number | null) =>
        part !== null && carried.has(part) ? part : null;
      const before = kept(cut.before);
      const after = kept(cut.after);
      return [
        {
          pageIndex,
          mcid,
          alt,
          lang,
          decorative: false,
          cut: { type, from: cut.from, before, after },
        },
      ];
    });
  }

  /** Record a font file PDFium embeds whole, so the save can subset it. */
  recordEmbeddedFontFile(bytes: Uint8Array): void {
    this._embeddedFontFiles.push(bytes);
  }

  /** The exact font files embedded into this document during the session. */
  embeddedFontFiles(): readonly Uint8Array[] {
    return this._embeddedFontFiles;
  }

  registerOwnedFont(font: FontRef): void {
    this.ownedFonts.set(font.id, font);
  }

  ownedFont(id: string): FontRef | undefined {
    return this.ownedFonts.get(id);
  }

  findOwnedFont(matches: (font: FontRef) => boolean): FontRef | undefined {
    for (const font of this.ownedFonts.values()) if (matches(font)) return font;
    return undefined;
  }

  ownedFontAt(pointer: number): FontRef | undefined {
    for (const font of this.ownedFonts.values())
      if (font.pointer === pointer) return font;
    return undefined;
  }

  /** Iterate loaded pages without forcing more page loads. */
  loadedPages(): Page[] {
    const shown = new Set(this.order);
    return Array.from(this.pageCache.values()).filter((page) =>
      shown.has(page.index),
    );
  }

  scratchPageFor(page: Page): { doc: EditorDocument; page: Page } {
    this.scratch ??= new EditorDocument(
      this.module,
      this.module.FPDF_CreateNewDocument(),
      EMPTY,
      null,
      new Map(),
      new Map(),
      null,
      null,
      null,
    );
    return { doc: this.scratch, page: this.scratch.blankPageLike(page) };
  }

  private blankPageLike(like: Page): Page {
    const cached = this.pageCache.get(like.index);
    if (cached) return cached;
    const m = this.module;
    const d = like.display;
    const pagePtr = m.FPDFPage_New(
      this.docPtr,
      this.pageCache.size,
      d.cropWidth,
      d.cropHeight,
    );
    if (!pagePtr) throw new Error("EditorDocument: failed to add a page");
    const right = d.cropLeft + d.cropWidth;
    const top = d.cropBottom + d.cropHeight;
    m.FPDFPage_SetMediaBox(pagePtr, d.cropLeft, d.cropBottom, right, top);
    m.FPDFPage_SetCropBox(pagePtr, d.cropLeft, d.cropBottom, right, top);
    m.FPDFPage_SetRotation(pagePtr, d.rotate);
    const page = new Page({
      index: like.index,
      pagePtr,
      width: like.width,
      height: like.height,
      display: d,
    });
    this.pageCache.set(like.index, page);
    return page;
  }

  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this.scratch?.dispose();
    this.scratch = null;
    if (this.formEnvPtr) {
      const m = this.module as unknown as {
        FORM_OnBeforeClosePage?: (pagePtr: number, env: number) => void;
        FPDFDOC_ExitFormFillEnvironment?: (env: number) => void;
      };
      for (const pagePtr of this.formLoadedPages) {
        try {
          m.FORM_OnBeforeClosePage?.(pagePtr, this.formEnvPtr);
        } catch {
          /* best-effort */
        }
      }
      try {
        m.FPDFDOC_ExitFormFillEnvironment?.(this.formEnvPtr);
      } catch {
        /* best-effort */
      }
      this.formEnvPtr = null;
    }
    this.closeFormInfo();
    this.formLoadedPages.clear();
    for (const page of this.pageCache.values()) {
      try {
        this.module.FPDF_ClosePage(page.pagePtr);
      } catch {
        /* best-effort */
      }
    }
    this.pageCache.clear();
    this.structureCache.clear();
    for (const font of this.ownedFonts.values()) {
      font.dispose();
    }
    this.ownedFonts.clear();
    clearTimeout(this.raw?.release);
    this.raw = null;
    this.artifactKindListeners.clear();
    forgetArtifactKinds(this.module, this);
    closeDocAndFreeBuffer(this.module, this.docPtr);
    releaseScratch(this.module);
    documentClosed();
  }
}

/** The catalog /Lang; null when absent, empty, or unreadable. */
function readCatalogLang(
  module: WrappedPdfiumModule,
  docPtr: number,
): string | null {
  try {
    return readString(module, docPtr, module.FPDFCatalog_GetLanguage) || null;
  } catch {
    return null;
  }
}

/** The Info dictionary's /Title; null when absent, empty, or unreadable. */
function readInfoTitle(
  module: WrappedPdfiumModule,
  docPtr: number,
): string | null {
  try {
    return (
      readString(module, docPtr, (doc, buf, len) =>
        module.FPDF_GetMetaText(doc, "Title", buf, len),
      )?.trim() || null
    );
  } catch {
    return null;
  }
}

/** A reading unit before the session's groups and captions merge it into another. */
interface BlockUnit extends ReadingUnit {
  /** Where the file's tree reads it (FileReadingOrder.position); null for one the session made. */
  tree: number | null;
}

/** What a BlockUnit is, before what it holds on the page is gathered. */
type UnitIdentity = Omit<BlockUnit, "mcids" | "widgets">;

function readingUnit({
  key,
  role,
  type,
  mcids,
  widgets,
  movable,
}: BlockUnit): ReadingUnit {
  return { key, role, type, mcids: [...mcids], widgets: [...widgets], movable };
}

interface OutlineBlock {
  key: string;
  /** Null for an untyped block. */
  type: StructureType | null;
  pageIndex: number | null;
  /** In reading order. */
  mcids: number[];
  partOf?: number[];
}

/**
 * Change `blocks` as cutElements changes the tree for `edit`: an inline or
 * removed cut stays in its owner; any other splits the owner around it, the
 * owner keeping what is read before, a block of the owner's type taking what
 * is read after. Must stay in step with cutElements.
 */
function applyCut(
  blocks: OutlineBlock[],
  pageIndex: number,
  edit: StructureEdit,
  ownerKey: string,
  structure: PageStructure,
): void {
  const { type, from, before, after } = edit.cut!;
  // By MCID before key: a split owner's key stays on only one of its parts.
  let at = blocks.findIndex(
    (block) => block.pageIndex === pageIndex && block.mcids.includes(from[0]),
  );
  if (at < 0) at = blocks.findIndex((block) => block.key === ownerKey);
  const owner = blocks.at(at);
  const first = owner?.mcids.indexOf(from[0]) ?? -1;
  const last = owner?.mcids.indexOf(from.at(-1)!) ?? -1;
  const read = owner
    ? [...owner.mcids.slice(0, first), ...(before === null ? [] : [before])]
    : [];
  const later = owner
    ? [...(after === null ? [] : [after]), ...owner.mcids.slice(last + 1)]
    : [];

  if (type === null || isInlineType(type)) {
    if (owner && first >= 0) owner.mcids = [...read, edit.mcid, ...later];
    return;
  }
  const cut: OutlineBlock = {
    key: structure.block(edit.mcid)!.key,
    type,
    pageIndex,
    mcids: [edit.mcid],
  };
  if (!owner || first < 0 || last < 0) {
    blocks.splice(at < 0 ? blocks.length : at + 1, 0, cut);
    return;
  }
  cut.partOf = [...owner.mcids, ...read, ...later];
  if (read.length === 0 && later.length === 0) {
    blocks[at] = { ...cut, key: owner.key };
  } else if (read.length === 0) {
    owner.mcids = later;
    blocks.splice(at, 0, cut);
  } else if (later.length === 0) {
    owner.mcids = read;
    blocks.splice(at + 1, 0, cut);
  } else {
    owner.mcids = read;
    const rest = { ...owner, key: `${owner.key}:rest`, mcids: later };
    blocks.splice(at + 1, 0, cut, rest);
  }
}

/**
 * Where an added element goes among `blocks`, as the save places it: after
 * the block `anchor` names on its page, else before the page's first block,
 * else before the next page's.
 */
function insertionPoint(
  blocks: readonly { key: string; pageIndex: number | null }[],
  pageIndex: number,
  anchor: string | null,
): number {
  // Added keys repeat across pages; a file block spanning pages is listed
  // under its first.
  const onPage = blocks.findIndex(
    (block) => block.key === anchor && block.pageIndex === pageIndex,
  );
  const at =
    onPage >= 0 ? onPage : blocks.findIndex((block) => block.key === anchor);
  if (at >= 0) return at + 1;
  const next = blocks.findIndex(
    (block) => block.pageIndex !== null && block.pageIndex >= pageIndex,
  );
  return next >= 0 ? next : blocks.length;
}

/**
 * The added element each cut's text was taken from, through cuts from cuts,
 * by the cut's MCID and those it gave the text it was cut from. Cuts from
 * the file's elements are left out.
 */
function addedOwners(
  added: ReadonlyMap<number, AddedElement>,
  cuts: readonly CutElement[],
): Map<number, number> {
  const owners = new Map<number, number>();
  for (const { mcid, cut } of cuts) {
    const from = cut.from[0];
    const owner = added.has(from) ? from : owners.get(from);
    if (owner === undefined) continue;
    for (const part of [mcid, ...givenMcids(cut)]) owners.set(part, owner);
  }
  return owners;
}

/**
 * The added tables as the save writes them, a cell whose content was deleted
 * left empty, each by the first of its MCIDs still on the page; a table with
 * none left is dropped. Records in `owners` that its cells' MCIDs stand for
 * the table, so content placed after one is placed after the table.
 */
function carriedTables(
  tables: ReadonlyMap<number, AddedTable>,
  carried: ReadonlySet<number>,
  owners: Map<number, number>,
): Map<number, AddedTable> {
  const out = new Map<number, AddedTable>();
  for (const table of tables.values()) {
    const cells = table.cells.map((cell) =>
      cell.mcid !== null && carried.has(cell.mcid)
        ? cell
        : { ...cell, mcid: null },
    );
    const kept = { ...table, cells };
    if (!cells.some((cell) => cell.mcid !== null)) continue;
    const address = addedTableMcid(kept);
    out.set(address, kept);
    for (const { mcid } of table.cells) {
      if (mcid !== null) owners.set(mcid, address);
    }
  }
  return out;
}

/** An added table's cell key: its MCID, or for an empty cell its place among the cells. */
function addedCellKey(mcid: number | null, index: number): string {
  return mcid === null ? `empty:${index}` : String(mcid);
}

/**
 * `edits`, keyed by MCID, reordered so each comes after the edit adding the
 * element it is placed after. A cycle is broken where it closes, that element
 * placing as though its anchor were not added.
 */
function anchorsFirst(edits: Map<number, StructureEdit>): StructureEdit[] {
  const ordered: StructureEdit[] = [];
  for (const start of [...edits.keys()]) {
    const chain: StructureEdit[] = [];
    let mcid: number | null = start;
    while (mcid !== null && edits.has(mcid)) {
      const edit: StructureEdit = edits.get(mcid)!;
      edits.delete(mcid);
      chain.push(edit);
      mcid = edit.newElement!.after;
    }
    ordered.push(...chain.reverse());
  }
  return ordered;
}

function commentEdit(
  pageIndex: number,
  page: Page | null,
  { comment, newAnnot, contents }: CommentEdit,
): AnnotationEdit | null {
  if (!newAnnot && contents === undefined) return null;
  return {
    pageIndex,
    annotation: comment.annotation,
    ...(contents !== undefined && { contents }),
    ...(newAnnot && {
      newElement: {
        type: "Annot" as const,
        after: page && taggedMcidBeforeAnnotation(page, comment.rect),
      },
    }),
  };
}

function popupEdit(
  pageIndex: number,
  { comment, popup }: CommentEdit,
): AnnotationEdit | null {
  if (!popup) return null;
  return {
    pageIndex,
    annotation: popup.annotation,
    ...(popup.contents !== undefined && { contents: popup.contents }),
    ...(popup.joins && { sameElementAs: comment.annotation }),
  };
}

function safely<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

/** `edit` with a Caption it would write made a P: the type an orphaned caption saves as. */
function withoutCaptionType(edit: StructureEdit): StructureEdit {
  const out = { ...edit };
  if (out.type === "Caption") out.type = "P";
  if (out.newElement?.type === "Caption") {
    out.newElement = { ...out.newElement, type: "P" };
  }
  if (out.cut?.type === "Caption") out.cut = { ...out.cut, type: "P" };
  return out;
}

/**
 * Whether a list labelled `numbering` is numbered. Lists of the two kinds
 * read one after another are two lists, as detectLists finds them.
 */
function numberingKind(
  numbering: ListNumbering | null,
): "ordered" | "unordered" {
  return numbering === null ||
    numbering === "Disc" ||
    numbering === "Circle" ||
    numbering === "Square"
    ? "unordered"
    : "ordered";
}

/**
 * What `keep` makes of each of `members` it keeps (null drops one), at
 * levels a group can be written with (GroupMember.level): each as deep as
 * it has kept members above it it is nested in. Every member nested in one
 * dropped moves up a level, so siblings stay siblings.
 */
function nestable<T extends { level: number }, U extends { level: number }>(
  members: readonly T[],
  keep: (member: T) => U | null,
): U[] {
  const ancestors: { level: number; kept: boolean }[] = [];
  return members.flatMap((member) => {
    while ((ancestors.at(-1)?.level ?? -1) >= member.level) ancestors.pop();
    const kept = keep(member);
    const level = ancestors.filter((ancestor) => ancestor.kept).length;
    ancestors.push({ level: member.level, kept: kept !== null });
    if (!kept) return [];
    return kept.level === level ? [kept] : [{ ...kept, level }];
  });
}
