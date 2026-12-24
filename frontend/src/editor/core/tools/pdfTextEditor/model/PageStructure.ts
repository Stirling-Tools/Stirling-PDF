import type { Furniture } from "@editor/tools/pdfTextEditor/model/artifactKind";
import type { CommentAnnotation } from "@editor/tools/pdfTextEditor/model/CommentAnnotation";
import type { LinkAnnotation } from "@editor/tools/pdfTextEditor/model/LinkAnnotation";
import { PageComments } from "@editor/tools/pdfTextEditor/model/PageComments";
import {
  PageFormFields,
  type FieldTooltips,
} from "@editor/tools/pdfTextEditor/model/PageFormFields";
import type { WidgetAnnotation } from "@editor/tools/pdfTextEditor/model/WidgetAnnotation";
import type {
  StructureRole,
  StructureType,
} from "@editor/tools/pdfTextEditor/model/structureTypes";
import type {
  TableCellTags,
  TableGrid,
} from "@editor/tools/pdfTextEditor/model/tableTags";

/** One structure element as the page sees it, read once when the page is first asked about. */
export interface StructureElement extends StructureRole {
  /** The element's StructureBlock key: equal to `block.key` when it is a block itself. */
  key: string;
  alt: string | null;
  actualText: string | null;
  /** Its own /Lang, as the file has it; null for none. */
  lang: string | null;
  /**
   * The MCIDs the element owns on this page. The PDFium fallback cannot tell
   * pages apart, so there it can also list other pages' MCIDs.
   */
  mcids: number[];
  /**
   * True when the element's content is all marked content on its pages: no
   * child elements, annotations or form XObject content.
   */
  onlyMarkedContent: boolean;
  block: StructureBlock;
}

/**
 * The block-level element content belongs to: the element itself, or for an
 * inline one (a Link in a P, an Lbl in an LI) its nearest block ancestor.
 * Text is grouped by block, so a link does not split its paragraph.
 */
export interface StructureBlock extends StructureRole {
  /** Distinguishes blocks within one read of the tree; not stable across reads. */
  key: string;
}

/**
 * Elements that sit inside a block rather than being one: the inline-level
 * types (ISO 32000-1 14.8.4.4, plus PDF 2.0's Em, Strong and Sub), the two
 * halves of a list item, and NonStruct, whose content is processed as if it
 * were its parent's (14.8.4.2).
 */
const INLINE_TYPES: ReadonlySet<StructureType> = new Set<StructureType>([
  "Span",
  "Quote",
  "Note",
  "Reference",
  "BibEntry",
  "Code",
  "Link",
  "Annot",
  "Ruby",
  "RB",
  "RT",
  "RP",
  "Warichu",
  "WT",
  "WP",
  "Em",
  "Strong",
  "Sub",
  "Lbl",
  "LBody",
  "NonStruct",
]);

/**
 * Elements that hold blocks rather than text. An inline type placed directly
 * in one is used as a block (a Code listing in a Sect), so it is its own.
 */
const GROUPING_TYPES: ReadonlySet<StructureType> = new Set<StructureType>([
  "Document",
  "DocumentFragment",
  "Part",
  "Art",
  "Sect",
  "Div",
  "BlockQuote",
  "Aside",
  "Private",
  "TOC",
  "Index",
  "L",
  "Table",
  "THead",
  "TBody",
  "TFoot",
  "TR",
]);

/**
 * The block an element belongs to, given itself as a block and its parent,
 * null at the top of the tree. A custom role is neither inline nor grouping:
 * nothing says what it holds.
 */
export function containingBlock(
  own: StructureBlock,
  parent: { type: StructureType | null; block: StructureBlock } | null,
): StructureBlock {
  const inline = own.type !== null && isInlineType(own.type);
  const grouping = parent?.type != null && GROUPING_TYPES.has(parent.type);
  return parent !== null && inline && !grouping ? parent.block : own;
}

export function isInlineType(type: StructureType): boolean {
  return INLINE_TYPES.has(type);
}

/** An unsaved change to an element, and the MCID the save addresses it by. */
export interface StructureElementEdit {
  mcid: number;
  /** The /Alt to save; null removes it. */
  alt: string | null;
  /** Turn the element's content into an artifact and drop the element. */
  decorative: boolean;
  /** The page furniture the artifact is, when `decorative`; absent for a plain one. */
  furniture?: Furniture;
}

/**
 * Types whose /Alt stands in for the content. On any other element it would
 * replace text a reader speaks, so a description there is refused.
 */
export const DESCRIBABLE_TYPES = [
  "Figure",
  "Formula",
] as const satisfies readonly StructureType[];

export type DescribableType = (typeof DESCRIBABLE_TYPES)[number];

export function isDescribableType(
  type: StructureType | null,
): type is DescribableType {
  return DESCRIBABLE_TYPES.some((describable) => describable === type);
}

/** Why the save cannot write descriptions for a page. */
export type ReadOnlyReason = "encrypted" | "unreadable";

/** Why content cannot take a description. */
export type DescriptionBlocker = "untagged" | "not-figure" | ReadOnlyReason;

/**
 * Why content cannot be marked decorative. "not-content" is an element that
 * is neither a figure nor a block of text, such as a list item, whose
 * structure would be left broken without it.
 */
export type DecorativeBlocker =
  | "untagged"
  | "not-content"
  | "mixed-content"
  | ReadOnlyReason;

/** What a whole element's text can be retagged as. Lbl, Span and Reference only tag part of one (TEXT_RANGE_TYPES). */
export const TEXT_BLOCK_TYPES = [
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "Quote",
  "Note",
  "Code",
  "BibEntry",
  "Formula",
] as const satisfies readonly StructureType[];

/**
 * What part of an element's text can be tagged as: an inline type joins the
 * element, and any other splits the element around it.
 */
export const TEXT_RANGE_TYPES = [
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "Lbl",
  "Span",
  "Quote",
  "Note",
  "Reference",
  "Code",
] as const satisfies readonly StructureType[];

/** What an inline element of the file's own can be retagged as: changing it to a block would split its block. */
const INLINE_RANGE_TYPES: readonly StructureType[] =
  TEXT_RANGE_TYPES.filter(isInlineType);

const RETAGGABLE_TYPES: ReadonlySet<StructureType> = new Set<StructureType>([
  ...TEXT_BLOCK_TYPES,
  "H",
  "Caption",
]);

/**
 * The Figure or Table a caption belongs to, by content on the page it owns:
 * the Figure's own, or a cell's of the Table.
 */
export interface CaptionHolder {
  pageIndex: number;
  mcid: number;
  /** True for a caption read before what it captions, its first kid; false for one read after, its last. */
  first: boolean;
}

/**
 * Elements that only group blocks: the save places a block it adds only in
 * one of these, and a block can be moved out of one into a caption or group
 * and leave nothing behind it broken.
 */
export const BLOCK_CONTAINER_TYPES: ReadonlySet<StructureType> =
  new Set<StructureType>([
    "Document",
    "DocumentFragment",
    "Part",
    "Art",
    "Sect",
    "Div",
    "BlockQuote",
    "Aside",
    "NonStruct",
  ]);

/**
 * What the session can wrap blocks in, and the element each block is wrapped
 * in first. A list item's block becomes its LBody, beside the item's Lbl.
 */
export const BLOCK_GROUP_ITEMS = {
  TOC: "TOCI",
  L: "LI",
} as const satisfies Partial<Record<StructureType, StructureType>>;

export type BlockGroupType = keyof typeof BLOCK_GROUP_ITEMS;

/** How a list's items are labelled: the /ListNumbering attribute (ISO 32000-1 Table 347). */
export type ListNumbering =
  | "Disc"
  | "Circle"
  | "Square"
  | "Decimal"
  | "UpperRoman"
  | "LowerRoman"
  | "UpperAlpha"
  | "LowerAlpha";

/**
 * Why a block cannot join a group: only a paragraph standing on its own
 * can, not one in a table, inside another element such as a list item, or
 * in another group.
 */
export type GroupBlocker =
  | "untagged"
  | "not-paragraph"
  | "in-table"
  | "nested"
  | "grouped"
  | ReadOnlyReason;

/**
 * Why text cannot be retagged. "not-text" is a block holding more than text,
 * such as a list item or table cell, whose retagging would break the
 * structure around it.
 */
export type RetagBlocker = "untagged" | "not-text" | ReadOnlyReason;

/** The type the session has retagged a block as, by block key; null when it has not. */
export type RetagLookup = (key: string) => StructureType | null;

/**
 * How one of the file's elements reads, by key, once the session untagged
 * the table or list it is in: "paragraph" for a cell or list item,
 * "item-part" for a list item's Lbl or LBody, whose text reads as the
 * item's (see replaceListWithParagraphs); null for any other.
 */
export type UntaggedRole = (key: string) => "paragraph" | "item-part" | null;

/**
 * The description of one of the file's blocks as the session has it, by
 * block key; undefined when the document knows no such block.
 */
export type DescriptionLookup = (key: string) => string | null | undefined;

type AddedStructureElement = StructureElement & { type: StructureType };

/**
 * Text the session cut out of an element into a new one. An inline type
 * joins the element it was cut from; any other splits it, the cut becoming
 * a sibling.
 */
export interface ContentCut {
  /**
   * The MCIDs the text was cut from, in reading order: consecutive kids of
   * one element. All of their content is in the cut but for the parts
   * `before` and `after` mark. A cut of only untagged or artifact text names
   * the MCID of its owner's text read beside it, all of which `before` or
   * `after` marks.
   */
  from: readonly number[];
  /**
   * The MCID of the content cut from that is read before the cut: the first
   * of `from`, or one the cut gave it. Null when there is none.
   */
  before: number | null;
  /** As `before`, for the content read after the cut, and the last of `from`. */
  after: number | null;
}

/** The MCIDs a cut gave to the content it was cut from. */
export function givenMcids(cut: ContentCut): number[] {
  return [cut.before, cut.after].filter(
    (mcid): mcid is number => mcid !== null && !cut.from.includes(mcid),
  );
}

/** An element the session cut out of another's text. */
export interface CutElement {
  mcid: number;
  /** Null once removed: the save gives the text back to the element it was cut from. */
  type: StructureType | null;
  alt: string | null;
  /** Null to read it in the language of the element it was cut from. */
  lang: string | null;
  cut: ContentCut;
}

/** What an element marking part of a block's text can be changed to. */
export interface InnerOptions {
  /** Empty when its type cannot be changed. */
  types: readonly StructureType[];
  removable: boolean;
}

/** A change to one of the file's elements marking part of a block's text. */
export interface InnerElementEdit {
  mcid: number;
  /** Null removes the element, its content joining its parent. */
  type: StructureType | null;
}

/** An element the session adds for content the file leaves untagged. */
export interface AddedElement {
  mcid: number;
  type: StructureType;
  /** The /Alt to save; null for none. */
  alt: string | null;
  /** The /Lang to save; null for none. */
  lang: string | null;
  /**
   * The MCID of the content it reads after, null for first, fixed when it was
   * added. Absent when its place follows from where it sits on the page.
   */
  follows?: number | null;
}

/** A cell of a table the session tags, holding its content as one MCID. */
export interface AddedTableCell extends TableCellTags {
  /** Null for an empty cell, which is tagged with no content. */
  mcid: number | null;
}

/**
 * A table the session tags from untagged content. It is known by its first
 * cell's MCID, which the save addresses it by.
 */
export type AddedTable = TableGrid<AddedTableCell>;

/** The MCID an added table is known by. Throws for one with no content, which cannot be added. */
export function addedTableMcid(table: AddedTable): number {
  const first = table.cells.find((cell) => cell.mcid !== null)?.mcid;
  if (first === undefined || first === null) {
    throw new Error("A table with no content cannot be tagged");
  }
  return first;
}

/** A change to the /Lang of one of the file's elements marking part of a block's text. */
export interface ElementLanguageEdit {
  mcid: number;
  /** Null removes it. */
  lang: string | null;
}

/** The page's annotations the save can give an element. */
export interface PageAnnotations {
  links: readonly LinkAnnotation[];
  widgets: readonly WidgetAnnotation[];
  comments: readonly CommentAnnotation[];
}

const NO_ANNOTATIONS: PageAnnotations = {
  links: [],
  widgets: [],
  comments: [],
};

/** A change to one of the page's link annotations, for the save (see AnnotationEdit). */
export interface LinkEdit {
  annotation: number;
  /** The MCID of the Link element to give it to; absent leaves it as the file has it. */
  mcid?: number;
  /** The /Contents to save, null for none; absent leaves the file's. */
  contents?: string | null;
}

/**
 * The structure elements of one page plus the session's unsaved edits to
 * them, and the elements it adds. Edits are keyed by element rather than MCID,
 * so an element that owns several MCIDs has one edit however it was
 * addressed. A description belongs to the block, not to the element owning
 * the content: the document holds the file's blocks' (DescriptionLookup), as
 * a block can span pages and own no content itself; the page holds those of
 * the blocks it adds.
 */
export class PageStructure {
  readonly elements: readonly StructureElement[];
  private readonly byMcid = new Map<number, StructureElement>();
  private readonly edits = new Map<StructureElement, StructureElementEdit>();
  private readonly added = new Map<number, AddedStructureElement>();
  /** AddedElement.follows, by the added element's MCID. */
  private readonly follows = new Map<number, number | null>();
  /** By the new element's MCID, in the order made: a later cut can take text from an earlier one. */
  private readonly cuts = new Map<
    number,
    { cut: ContentCut; owner: StructureElement }
  >();
  private readonly fileElements: ReadonlySet<StructureElement>;
  /** Changes to the file's inner elements: null for one the session removed. */
  private readonly innerChanges = new Map<
    StructureElement,
    StructureType | null
  >();
  /**
   * What a removed inner element's text belongs to, by block key, where the
   * block owns no content of its own on the page to stand for it.
   */
  private readonly standIns = new Map<string, StructureElement>();
  /**
   * The session's /Lang for elements by key: the file's inner elements and
   * the elements it adds. A file block's is held by the document, since a
   * block can span pages.
   */
  private readonly langs = new Map<string, string | null>();
  private readonly linkAnnotations: ReadonlyMap<number, LinkAnnotation>;
  /** The MCID of the element the session gives each link annotation to, by annotation. */
  private readonly linkHolders = new Map<number, number>();
  /** The session's /Contents for link annotations, by annotation. */
  private readonly linkContentsEdits = new Map<number, string | null>();
  /** Tables the session tags, by the MCID each is known by (addedTableMcid). */
  private readonly tables = new Map<number, AddedTable>();
  /** By each cell's MCID, the MCID its table is known by. */
  private readonly tableOf = new Map<number, number>();

  /** Why the save cannot write descriptions for this page, or null when it can. */
  readonly readOnly: ReadOnlyReason | null;
  readonly formFields: PageFormFields;
  readonly comments: PageComments;
  /**
   * The length of the page's ParentTree array, so the first MCID it has no
   * slot for; null when the page has no array to add an element to.
   */
  private readonly slotCount: number | null;
  private readonly retaggedAs: RetagLookup;
  private readonly untaggedRole: UntaggedRole;
  private readonly describedAs: DescriptionLookup;

  constructor(
    elements: readonly StructureElement[],
    readOnly: ReadOnlyReason | null = null,
    slotCount: number | null = null,
    retaggedAs: RetagLookup = () => null,
    annotations: PageAnnotations = NO_ANNOTATIONS,
    fieldTooltips?: FieldTooltips,
    describedAs: DescriptionLookup = () => undefined,
    untaggedRole: UntaggedRole = () => null,
    tagsPopups?: () => boolean,
  ) {
    this.elements = elements;
    this.readOnly = readOnly;
    this.slotCount = slotCount;
    this.retaggedAs = retaggedAs;
    this.untaggedRole = untaggedRole;
    this.describedAs = describedAs;
    this.linkAnnotations = new Map(
      annotations.links.map((link) => [link.annotation, link]),
    );
    this.formFields = new PageFormFields(
      annotations.widgets,
      readOnly,
      fieldTooltips,
    );
    this.comments = new PageComments(
      annotations.comments,
      readOnly,
      tagsPopups,
    );
    this.fileElements = new Set(elements);
    for (const el of elements) {
      for (const mcid of el.mcids) this.byMcid.set(mcid, el);
    }
  }

  get tagged(): boolean {
    return this.elements.length > 0;
  }

  element(mcid: number): StructureElement | null {
    return this.byMcid.get(mcid) ?? null;
  }

  /**
   * True when an element, the file's or one added, owns the content `mcid` marks.
   * Content no element owns, such as a page merged in without its file's tree,
   * is untagged however it is marked.
   */
  owns(mcid: number): boolean {
    // A page whose tags can't be read may own anything: treat its content as tagged.
    return this.readOnly !== null || this.element(mcid) !== null;
  }

  /**
   * The block the content `mcid` marks belongs to, as the session has
   * retagged it; null when no element owns it.
   */
  block(mcid: number): StructureBlock | null {
    const block = this.element(mcid)?.block;
    if (!block) return null;
    const type = this.retaggedAs(block.key);
    return type ? { key: block.key, role: type, type } : block;
  }

  /** Why the block the text `mcid` marks belongs to cannot be retagged, or null when it can. */
  cannotRetag(mcid: number): RetagBlocker | null {
    const el = this.element(mcid);
    if (!el) return "untagged";
    if (this.readOnly) return this.readOnly;
    // A custom role's meaning is unknown, and giving it a standard one is the fix.
    const type = this.readsAsParagraph(el.block.key) ? "P" : el.block.type;
    if (type !== null && !RETAGGABLE_TYPES.has(type)) return "not-text";
    // The file's own Caption sits inside what it captions: retagged, its
    // text would stay inside the Figure or Table.
    if (type === "Caption" && this.addedBlockMcid(el.block.key) === null) {
      return "not-text";
    }
    return null;
  }

  /**
   * Why the block the text `mcid` marks belongs to cannot take a language,
   * or null when it can. Any block can: a list item or table cell in another
   * language is as common as a paragraph.
   */
  cannotSetLanguage(mcid: number): RetagBlocker | null {
    if (!this.element(mcid)) return "untagged";
    // The save writes an added table's cells with no /Lang.
    if (this.tableOf.has(mcid)) return "not-text";
    return this.readOnly;
  }

  /**
   * Why the block the content `mcid` marks belongs to cannot take a
   * description, or null when it can.
   */
  cannotDescribe(mcid: number): DescriptionBlocker | null {
    const block = this.block(mcid);
    if (!block) return "untagged";
    if (this.readOnly) return this.readOnly;
    return isDescribableType(block.type) ? null : "not-figure";
  }

  /**
   * The figure or formula type of the block the content `mcid` marks belongs
   * to, as the session has it; null when it is neither.
   */
  describableType(mcid: number): DescribableType | null {
    const type = this.block(mcid)?.type ?? null;
    return isDescribableType(type) ? type : null;
  }

  /**
   * Why the content `mcid` marks cannot be marked decorative, or null when it
   * can: a figure or formula, or one of the file's blocks of text, owning
   * nothing but marked content.
   */
  cannotMarkDecorative(mcid: number): DecorativeBlocker | null {
    const el = this.element(mcid);
    if (!el) return "untagged";
    if (this.readOnly) return this.readOnly;
    if (!isDescribableType(el.type) && !this.isFileTextBlock(el)) {
      return "not-content";
    }
    return el.onlyMarkedContent && !this.hasCutsFrom(el)
      ? null
      : "mixed-content";
  }

  // A cell or item of a table or list the session untagged is left out: it is
  // still part of that, and turning it into an artifact would break it when
  // it is put back.
  private isFileTextBlock(el: StructureElement): boolean {
    return (
      this.fileElements.has(el) &&
      el.key === el.block.key &&
      !this.readsAsParagraph(el.key) &&
      this.cannotRetag(el.mcids[0]) === null
    );
  }

  private readsAsParagraph(key: string): boolean {
    return this.untaggedRole(key) === "paragraph";
  }

  /** True when the session cut text out of `el`, which then still reads as part of it. */
  private hasCutsFrom(el: StructureElement): boolean {
    return [...this.cuts.values()].some(({ owner }) => owner === el);
  }

  /** True when the session has marked the element owning `mcid` decorative. */
  decorative(mcid: number): boolean {
    return this.editFor(mcid)?.decorative ?? false;
  }

  /** The page furniture the session marked the element owning `mcid` as; null when none. */
  furniture(mcid: number): Furniture | null {
    const edit = this.editFor(mcid);
    return (edit?.decorative && edit.furniture) || null;
  }

  /**
   * The description of the block the content `mcid` marks belongs to, as it
   * will be saved: the session's edit, else the file's.
   */
  alt(mcid: number): string | null {
    const key = this.element(mcid)?.block.key;
    if (key === undefined) return null;
    const added = this.addedBlockMcid(key);
    if (added !== null) return this.ownAlt(this.added.get(added)!);
    const described = this.describedAs(key);
    if (described !== undefined) return described;
    const own = this.elements.find((el) => el.key === key);
    return own ? this.ownAlt(own) : null;
  }

  private ownAlt(el: StructureElement): string | null {
    const edit = this.edits.get(el);
    return edit ? edit.alt : el.alt;
  }

  /** The unsaved edit to the element owning `mcid`, for a command to restore on undo. */
  editFor(mcid: number): StructureElementEdit | null {
    const el = this.element(mcid);
    return el ? (this.edits.get(el) ?? null) : null;
  }

  /**
   * Set the description of the element added for `mcid`. Throws when none
   * was added: the document holds the file's blocks' descriptions.
   */
  setAlt(mcid: number, alt: string | null): void {
    if (!this.added.has(mcid)) throw new Error(`MCID ${mcid} was not added`);
    const edit = this.editFor(mcid);
    this.setEdit(mcid, {
      mcid,
      alt,
      decorative: edit?.decorative ?? false,
      ...(edit?.furniture && { furniture: edit.furniture }),
    });
  }

  /**
   * Mark or unmark decorative, as `furniture` or a plain artifact, keeping
   * the description. Throws as setEdit does, and for an added element, whose
   * content is retagged instead.
   */
  setDecorative(
    mcid: number,
    decorative: boolean,
    furniture: Furniture | null = null,
  ): void {
    if (this.added.has(mcid)) {
      throw new Error(`MCID ${mcid} is an added element`);
    }
    // Unmarking leaves no edit: the description is the document's, not the mark's.
    if (!decorative) {
      this.setEdit(mcid, null);
      return;
    }
    this.setEdit(mcid, {
      mcid,
      alt: this.alt(mcid),
      decorative,
      ...(furniture && { furniture }),
    });
  }

  /** Throws when no element owns `mcid`: a command must not record an edit the save cannot address. */
  setEdit(mcid: number, edit: StructureElementEdit | null): void {
    const el = this.element(mcid);
    if (!el) throw new Error(`No structure element owns MCID ${mcid}`);
    if (edit) this.edits.set(el, edit);
    else this.edits.delete(el);
  }

  /** Edits to the file's elements; added elements are listed by addedElements. */
  pendingEdits(): StructureElementEdit[] {
    const added = new Set<StructureElement>(this.added.values());
    return [...this.edits]
      .filter(([el]) => !added.has(el))
      .map(([, edit]) => edit);
  }

  /** Why untagged content on this page cannot be given an element, or null when it can. */
  cannotAddElement(): DescriptionBlocker | null {
    if (this.readOnly) return this.readOnly;
    return this.slotCount === null ? "untagged" : null;
  }

  /**
   * An MCID no slot or added element on the page uses, above `contentMax`: the
   * highest MCID the page's content carries, -1 for none.
   */
  freeMcid(contentMax: number): number {
    const used = [
      ...this.added.keys(),
      ...this.cuts.keys(),
      ...this.cutGivenMcids(),
      ...this.tableOf.keys(),
    ];
    return Math.max(
      this.slotCount ?? 0,
      contentMax + 1,
      ...used.map((mcid) => mcid + 1),
    );
  }

  /** The MCIDs cuts gave to content read before or after them. */
  private cutGivenMcids(): number[] {
    return [...this.cuts.values()].flatMap(({ cut }) => givenMcids(cut));
  }

  isAdded(mcid: number): boolean {
    return this.added.has(mcid);
  }

  /**
   * Give the content `mcid` marks a new element, read after the content
   * `follows` marks when given (see `AddedElement.follows`). Throws when an
   * element already owns it.
   */
  addElement(mcid: number, type: StructureType, follows?: number | null): void {
    if (this.byMcid.has(mcid)) {
      throw new Error(`MCID ${mcid} already has an element`);
    }
    this.putAdded(mcid, type);
    if (follows !== undefined) this.follows.set(mcid, follows);
  }

  /**
   * Give the text `cut` takes from an element its own element of `type`,
   * the content it took now marked `mcid`. Throws when `mcid` already has an
   * element or no element owns the content it was cut from.
   */
  addCut(mcid: number, type: StructureType, cut: ContentCut): void {
    const owner = this.element(cut.from[0]);
    if (!owner)
      throw new Error(`No structure element owns MCID ${cut.from[0]}`);
    if (this.tableOf.has(cut.from[0])) {
      throw new Error(`MCID ${cut.from[0]} is in an added table`);
    }
    if (this.byMcid.has(mcid)) {
      throw new Error(`MCID ${mcid} already has an element`);
    }
    this.cuts.set(mcid, { cut, owner });
    this.putAdded(mcid, type);
    for (const given of givenMcids(cut)) this.byMcid.set(given, owner);
  }

  /** Change the type of the element added for `mcid`. Throws when none was added. */
  setAddedType(mcid: number, type: StructureType): void {
    const previous = this.added.get(mcid);
    if (!previous) throw new Error(`MCID ${mcid} was not added`);
    const edit = this.edits.get(previous);
    this.edits.delete(previous);
    const element = this.putAdded(mcid, type);
    if (edit) this.edits.set(element, edit);
  }

  private putAdded(mcid: number, type: StructureType): AddedStructureElement {
    const key = addedKey(mcid);
    const owner = this.cuts.get(mcid)?.owner;
    const own = { key, role: type, type };
    const element: AddedStructureElement = {
      role: type,
      type,
      alt: null,
      actualText: null,
      lang: null,
      mcids: [mcid],
      onlyMarkedContent: true,
      key,
      block: owner ? containingBlock(own, owner) : own,
    };
    this.added.set(mcid, element);
    this.byMcid.set(mcid, element);
    return element;
  }

  /**
   * The element the session added for untagged content `mcid` marks, where
   * nothing else depends on it: not cut from another element's text, and
   * with no text cut from it. Null otherwise.
   */
  standaloneAdded(mcid: number): AddedElement | null {
    const element = this.added.get(mcid);
    if (!element || this.cuts.has(mcid) || this.hasCutsFrom(element)) {
      return null;
    }
    return this.addedElement(mcid);
  }

  /** Put back an element removeElement dropped, as standaloneAdded read it. */
  restoreElement(element: AddedElement): void {
    this.addElement(element.mcid, element.type, element.follows);
    if (element.lang !== null) {
      this.langs.set(addedKey(element.mcid), element.lang);
    }
    if (element.alt !== null) this.setAlt(element.mcid, element.alt);
  }

  /** Drop an added element, its description and language, and the cut it was made by. */
  removeElement(mcid: number): void {
    const element = this.added.get(mcid);
    if (!element && !this.cuts.has(mcid)) return;
    this.added.delete(mcid);
    this.follows.delete(mcid);
    this.byMcid.delete(mcid);
    this.langs.delete(addedKey(mcid));
    if (element) this.edits.delete(element);
    const cut = this.cuts.get(mcid)?.cut;
    this.cuts.delete(mcid);
    for (const given of cut ? givenMcids(cut) : []) this.byMcid.delete(given);
  }

  /**
   * Tag untagged content as a table, each cell holding its content as one
   * MCID. Throws when an element already owns one of them, or the table has
   * no content.
   */
  addTable(table: AddedTable): void {
    const key = addedTableMcid(table);
    for (const { mcid } of table.cells) {
      if (mcid !== null && this.byMcid.has(mcid)) {
        throw new Error(`MCID ${mcid} already has an element`);
      }
    }
    this.putTable(key, table);
  }

  /** Change the tags of an added table's cells; its grid and content stay. Throws when no table is known by `key`. */
  setAddedTable(key: number, table: AddedTable): void {
    if (!this.tables.has(key))
      throw new Error(`No table added for MCID ${key}`);
    this.putTable(key, table);
  }

  private putTable(key: number, table: AddedTable): void {
    this.tables.set(key, table);
    for (const { mcid, type } of table.cells) {
      if (mcid === null) continue;
      const own = { key: addedKey(mcid), role: type, type };
      this.byMcid.set(mcid, {
        ...own,
        alt: null,
        actualText: null,
        lang: null,
        mcids: [mcid],
        onlyMarkedContent: true,
        block: own,
      });
      this.tableOf.set(mcid, key);
    }
  }

  /** Drop the table known by `key`, leaving its content untagged. */
  removeTable(key: number): void {
    const table = this.tables.get(key);
    if (!table) return;
    this.tables.delete(key);
    for (const { mcid } of table.cells) {
      if (mcid === null) continue;
      this.byMcid.delete(mcid);
      this.tableOf.delete(mcid);
    }
  }

  /** The added table holding the content `mcid` marks, and the MCID it is known by; null when none does. */
  addedTable(mcid: number): { key: number; table: AddedTable } | null {
    const key = this.tableOf.get(mcid);
    return key === undefined ? null : { key, table: this.tables.get(key)! };
  }

  /** Tables added for untagged content, by the MCID each is known by. */
  addedTables(): ReadonlyMap<number, AddedTable> {
    return this.tables;
  }

  /** Elements added for untagged content; cutElements lists the rest. */
  addedElements(): AddedElement[] {
    return [...this.added.keys()]
      .filter((mcid) => !this.cuts.has(mcid))
      .map((mcid) => this.addedElement(mcid));
  }

  /** Elements cut from others' text, in the order they were cut. */
  cutElements(): CutElement[] {
    return [...this.cuts].map(([mcid, { cut }]) => {
      const element = this.added.get(mcid);
      return {
        mcid,
        type: element?.type ?? null,
        alt: element ? this.ownAlt(element) : null,
        lang: this.langs.get(addedKey(mcid)) ?? null,
        cut,
      };
    });
  }

  /** True when the element is a block of text, which a block cut out of it can split. */
  canSplit(el: StructureElement): boolean {
    // A block split from a cell or list item would be written inside its row
    // or list if the table or list were put back; an inline element stays
    // valid either way.
    return (
      el.block.key === el.key &&
      !this.readsAsParagraph(el.key) &&
      this.cannotRetag(el.mcids[0]) === null
    );
  }

  /**
   * The role element `key` has as the session has it, one marking part of a
   * block's text; null once the session removed it. Throws when the page has
   * no such element.
   */
  innerType(key: string): StructureRole | null {
    const cut = this.cutMcid(key);
    if (cut !== null) {
      const type = this.added.get(cut)?.type;
      return type ? { role: type, type } : null;
    }
    const el = this.fileElement(key);
    if (this.untaggedRole(key) === "item-part") return null;
    const change = this.innerChanges.get(el);
    if (change === undefined) return el;
    return change === null ? null : { role: change, type: change };
  }

  /**
   * True when `el` marks part of block `blockKey`'s text: an inline element in
   * it, or text the session cut from it. The element of a neighbouring block
   * whose text was grouped in is not.
   */
  marksPartOf(el: StructureElement, blockKey: string): boolean {
    if (el.key === blockKey) return false;
    const cut = this.cutMcid(el.key);
    if (cut !== null) return this.cuts.get(cut)!.owner.block.key === blockKey;
    return this.fileElements.has(el) && el.block.key === blockKey;
  }

  /** What element `key` can be changed to. Throws as innerType does. */
  innerOptions(key: string): InnerOptions {
    if (this.readOnly) return { types: [], removable: false };
    const cut = this.cutMcid(key);
    if (cut !== null) {
      const { owner } = this.cuts.get(cut)!;
      const types = this.canSplit(owner)
        ? TEXT_RANGE_TYPES
        : INLINE_RANGE_TYPES;
      return { types, removable: true };
    }
    const el = this.fileElement(key);
    // In a list item or table cell the element is part of that structure:
    // an LI's Lbl must stay one, as must an untagged list's, which the list
    // may be put back around.
    if (
      el.key === el.block.key ||
      this.untaggedRole(key) === "item-part" ||
      this.cannotRetag(el.mcids[0]) !== null
    ) {
      return { types: [], removable: false };
    }
    const inline = el.type !== null && INLINE_RANGE_TYPES.includes(el.type);
    return {
      types: inline ? INLINE_RANGE_TYPES : [],
      // Only marked content can join the parent without re-parenting
      // annotations or child elements.
      removable: el.type !== null && el.onlyMarkedContent,
    };
  }

  /**
   * Retag element `key`, or remove it with null, its text read as its
   * block's again. Throws as innerType does, and for a change innerOptions
   * does not offer, but for going back to the file's type: one the save
   * cannot write would fail every later save.
   */
  setInnerType(key: string, type: StructureType | null): void {
    const cut = this.cutMcid(key);
    const el = cut === null ? this.fileElement(key) : null;
    const options = this.innerOptions(key);
    const allowed =
      type === null
        ? options.removable
        : type === el?.type || options.types.includes(type);
    if (!allowed) throw new Error(`Element ${key} cannot become ${type}`);
    if (!el) {
      this.setCutType(cut!, type);
      return;
    }
    const holder = type === null ? this.standIn(el) : el;
    for (const mcid of el.mcids) this.byMcid.set(mcid, holder);
    if (type === el.type) this.innerChanges.delete(el);
    else this.innerChanges.set(el, type);
  }

  /** Changes to the file's inner elements, for the save. */
  innerEdits(): InnerElementEdit[] {
    return [...this.innerChanges].map(([el, type]) => ({
      mcid: el.mcids[0],
      type,
    }));
  }

  private setCutType(mcid: number, type: StructureType | null): void {
    if (type !== null) {
      if (this.added.has(mcid)) this.setAddedType(mcid, type);
      else this.putAdded(mcid, type);
      return;
    }
    const element = this.added.get(mcid);
    if (element) this.edits.delete(element);
    this.added.delete(mcid);
    this.byMcid.set(mcid, this.cuts.get(mcid)!.owner);
  }

  private cutMcid(key: string): number | null {
    for (const mcid of this.cuts.keys()) {
      if (addedKey(mcid) === key) return mcid;
    }
    return null;
  }

  private fileElement(key: string): StructureElement {
    const el = this.elements.find((candidate) => candidate.key === key);
    if (!el) throw new Error(`No element ${key} on the page`);
    return el;
  }

  /** The element a removed inner element's text belongs to: its block. */
  private standIn(el: StructureElement): StructureElement {
    const block = this.elements.find((other) => other.key === el.block.key);
    if (block) return block;
    const made = this.standIns.get(el.block.key) ?? {
      ...el.block,
      alt: null,
      actualText: null,
      lang: null,
      mcids: el.mcids,
      onlyMarkedContent: true,
      block: el.block,
    };
    this.standIns.set(el.block.key, made);
    return made;
  }

  private addedElement(mcid: number): AddedElement {
    const element: AddedElement = {
      mcid,
      type: this.added.get(mcid)!.type,
      alt: this.ownAlt(this.added.get(mcid)!),
      lang: this.langs.get(addedKey(mcid)) ?? null,
    };
    if (this.follows.has(mcid)) element.follows = this.follows.get(mcid)!;
    return element;
  }

  /**
   * The /Lang element `key` has as the session has it: one marking part of a
   * block's text, or one the session added. Throws when the page has no such
   * element.
   */
  ownLang(key: string): string | null {
    if (this.langs.has(key)) return this.langs.get(key)!;
    if (this.addedMcid(key) !== null) return null;
    return this.fileElement(key).lang;
  }

  /**
   * Set or, with null, remove element `key`'s /Lang. Throws as ownLang does,
   * and for a page whose save cannot write it.
   */
  setOwnLang(key: string, lang: string | null): void {
    if (this.readOnly) throw new Error(`The page is ${this.readOnly}`);
    const added = this.addedMcid(key) !== null;
    if (!added && lang === this.fileElement(key).lang) this.langs.delete(key);
    else this.langs.set(key, lang);
  }

  /** The /Lang the session set, by element key, over the file's. */
  ownLangEdits(): ReadonlyMap<string, string | null> {
    return this.langs;
  }

  /** Changes to the /Lang of the file's elements, but those the session removed, for the save. */
  langEdits(): ElementLanguageEdit[] {
    return this.elements.flatMap((el) =>
      this.langs.has(el.key) && this.innerChanges.get(el) !== null
        ? [{ mcid: el.mcids[0], lang: this.langs.get(el.key)! }]
        : [],
    );
  }

  /** The MCID of the element the session added as `key`, cut or not; null for the file's. */
  private addedMcid(key: string): number | null {
    for (const mcid of [...this.added.keys(), ...this.cuts.keys()]) {
      if (addedKey(mcid) === key) return mcid;
    }
    return null;
  }

  /** Whether any of this page's content belongs to block `key`. */
  holdsBlock(key: string): boolean {
    return this.elements.some((el) => el.block.key === key);
  }

  /** The MCID of the element the session added that is block `key`; null for a block the file has. */
  addedBlockMcid(key: string): number | null {
    for (const [mcid, element] of this.added) {
      if (element.key === key && element.block.key === key) return mcid;
    }
    return null;
  }

  /**
   * An MCID the file's own tree resolves to the element holding `mcid`'s
   * content, or for text cut into an inline element, to the element it was
   * cut from. Null for text in an element the session added.
   */
  fileMcid(mcid: number): number | null {
    const cut = this.cuts.get(mcid);
    const el = cut ? cut.owner : this.element(mcid);
    if (!el) return null;
    // A stand-in's MCIDs still name the removed element in the file, whose
    // block the save climbs to.
    if (this.fileElements.has(el) || this.isStandIn(el)) return el.mcids[0];
    return cut ? this.fileMcid(el.mcids[0]) : null;
  }

  private isStandIn(el: StructureElement): boolean {
    return this.standIns.get(el.key) === el;
  }

  /** The page's link annotations the save can give an element. */
  links(): LinkAnnotation[] {
    return [...this.linkAnnotations.values()];
  }

  /**
   * True when an element holds link `annotation`: the file's, or a Link the
   * session gave it to. One that has stopped being a Link no longer holds it.
   */
  linkHeld(annotation: number): boolean {
    const link = this.linkAnnotations.get(annotation);
    return link?.holder != null || this.sessionLinkHolder(annotation) !== null;
  }

  /**
   * Give link `annotation` to the Link element owning `mcid`, or take it back
   * with null. Throws for a page whose save cannot write it, an annotation
   * the page does not have or the file already gives an element, and an
   * MCID no Link owns.
   */
  holdLink(annotation: number, mcid: number | null): void {
    const link = this.editableLink(annotation);
    if (link.holder !== null) {
      throw new Error(`Link ${annotation} already has an element`);
    }
    if (mcid === null) {
      this.linkHolders.delete(annotation);
      return;
    }
    if (this.element(mcid)?.type !== "Link") {
      throw new Error(`No Link owns MCID ${mcid}`);
    }
    this.linkHolders.set(annotation, mcid);
  }

  /** The link annotations element `key` holds, as the session has it. */
  linksHeldBy(key: string): number[] {
    return this.links().flatMap(({ annotation, holder }) => {
      const held = holder ?? this.sessionLinkHolder(annotation)?.key;
      return held === key ? [annotation] : [];
    });
  }

  /** The link's /Contents as it will be saved: the session's, else the file's. Throws as holdLink does for an unknown annotation. */
  linkContents(annotation: number): string | null {
    if (this.linkContentsEdits.has(annotation)) {
      return this.linkContentsEdits.get(annotation)!;
    }
    return this.knownLink(annotation).contents;
  }

  /** Set or, with null, remove the link's /Contents. Throws for a page whose save cannot write it, or an unknown annotation. */
  setLinkContents(annotation: number, contents: string | null): void {
    const link = this.editableLink(annotation);
    if (contents === link.contents) this.linkContentsEdits.delete(annotation);
    else this.linkContentsEdits.set(annotation, contents);
  }

  /** Changes to the page's link annotations, for the save. */
  linkEdits(): LinkEdit[] {
    return this.links().flatMap(({ annotation }) => {
      const held = this.sessionLinkHolder(annotation) !== null;
      const described = this.linkContentsEdits.has(annotation);
      if (!held && !described) return [];
      return [
        {
          annotation,
          ...(held && { mcid: this.linkHolders.get(annotation)! }),
          ...(described && {
            contents: this.linkContentsEdits.get(annotation)!,
          }),
        },
      ];
    });
  }

  private sessionLinkHolder(annotation: number): StructureElement | null {
    const mcid = this.linkHolders.get(annotation);
    const el = mcid === undefined ? null : this.element(mcid);
    return el?.type === "Link" ? el : null;
  }

  private editableLink(annotation: number): LinkAnnotation {
    if (this.readOnly) throw new Error(`The page is ${this.readOnly}`);
    return this.knownLink(annotation);
  }

  private knownLink(annotation: number): LinkAnnotation {
    const link = this.linkAnnotations.get(annotation);
    if (!link) throw new Error(`No link annotation ${annotation} on the page`);
    return link;
  }
}

function addedKey(mcid: number): string {
  return `added:${mcid}`;
}
