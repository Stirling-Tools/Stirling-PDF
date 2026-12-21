import {
  BLOCK_CONTAINER_TYPES,
  containingBlock,
  type StructureBlock,
} from "@editor/tools/pdfTextEditor/model/PageStructure";
import {
  structureRole,
  type StructureRole,
} from "@editor/tools/pdfTextEditor/model/structureTypes";
import {
  setDictEntry,
  type RawPdf,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import {
  decodeTextString,
  encodeTextString,
} from "@editor/tools/pdfTextEditor/pdfdoc/textString";

export interface ElementNode extends StructureRole {
  block: StructureBlock;
  /** The parent element's object number; null at the top of the tree. */
  parent: number | null;
  /** Its own /Lang; null when it has none, or an empty one, which means unknown. */
  lang: string | null;
  /** The nearest ancestor's /Lang: what its content is read in without its own. */
  inheritedLang: string | null;
}

/**
 * The role and block of each element in a file's structure tree, read from
 * the raw objects as asked for. The editor reads blocks through this and the
 * save resolves them through it, so both mean the same element by a block.
 */
export class StructureNodes {
  private readonly nodes = new Map<number, ElementNode | null>();
  private readonly roleMap: string | null;
  /** The catalog's /Lang, which content no element gives one is read in. */
  private readonly documentLang: string | null;

  /**
   * `body` reads an object as the caller has it, so a pass that adds elements
   * can resolve them; by default, as the file has it. An element is read
   * once, when first asked about.
   */
  constructor(
    private readonly pdf: RawPdf,
    treeRootBody: string,
    private readonly body: (num: number) => string | null = (num) =>
      pdf.objectBody(num),
  ) {
    this.roleMap = pdf.resolve(treeRootBody, "RoleMap");
    const catalog = pdf.objectBody(pdf.rootNum);
    this.documentLang = catalog ? this.ownLang(catalog) : null;
  }

  /** Null for an object that is not a structure element. */
  node(num: number): ElementNode | null {
    if (this.nodes.has(num)) return this.nodes.get(num)!;
    // Set before recursing so a /P cycle ends as the top of the tree.
    this.nodes.set(num, null);
    const body = this.body(num);
    const s = body ? this.pdf.dictName(body, "S") : null;
    if (!body || s === null) return null;
    const role = structureRole(this.applyRoleMap(s));
    const parentNum = this.pdf.dictRef(body, "P");
    const parent = parentNum === null ? null : this.node(parentNum);
    const node = {
      ...role,
      block: containingBlock({ key: String(num), ...role }, parent),
      parent: parent ? parentNum : null,
      lang: this.ownLang(body),
      inheritedLang: parent ? (parent.lang ?? parent.inheritedLang) : null,
    };
    this.nodes.set(num, node);
    return node;
  }

  /** The object number of the block element `num` belongs to: `num` itself for a block. */
  blockOf(num: number): number {
    const node = this.node(num);
    return node ? Number(node.block.key) : num;
  }

  /**
   * The element new content read after (or before) element `num`'s content
   * is placed beside: its block, or the element holding that block whose
   * parent groups blocks (BLOCK_CONTAINER_TYPES), so new text read after a
   * table cell's paragraph lands after the table, not in the cell. A list
   * item's body also takes it: text between two items belongs to the first.
   * A custom role's meaning is unknown, so content is placed in one as it is
   * found.
   */
  placementSibling(num: number): number {
    let sibling = this.blockOf(num);
    for (;;) {
      const parent = this.node(sibling)?.parent ?? null;
      const type = parent === null ? null : this.node(parent)?.type;
      if (
        parent === null ||
        !type ||
        type === "LBody" ||
        BLOCK_CONTAINER_TYPES.has(type)
      ) {
        return sibling;
      }
      sibling = parent;
    }
  }

  /**
   * The element that moves with element `num` when the reading order
   * changes: the outermost element above it, itself included, that is not a
   * block container.
   */
  readingUnit(num: number): number | null {
    let unit: number | null = null;
    const seen = new Set<number>();
    for (let at: number | null = num; at !== null && !seen.has(at);) {
      seen.add(at);
      const node = this.node(at);
      if (node?.type && !BLOCK_CONTAINER_TYPES.has(node.type)) unit = at;
      at = node?.parent ?? null;
    }
    return unit;
  }

  /**
   * `body`, element `num`'s current body, with the /Lang it needs to be read
   * in the language it is read in now once moved under `newParent`: the one
   * it inherits, or the catalog's where no ancestor gives one, when it has
   * none of its own and the new parent's differs.
   * Null when its body cannot be written.
   */
  keepingLanguage(num: number, body: string, newParent: number): string | null {
    const node = this.node(num);
    const own = this.pdf.valueSpan(body, "Lang");
    const parent = this.node(newParent);
    const after =
      (parent ? (parent.lang ?? parent.inheritedLang) : null) ??
      this.documentLang;
    const before = node?.inheritedLang ?? this.documentLang;
    if (own || before === null || before === after) return body;
    return setDictEntry(body, "Lang", encodeTextString(before));
  }

  /**
   * Read elements `nums` again when next asked about, for a pass that gave
   * them a new parent. Elements below them keep their blocks: a block is
   * found by climbing to the nearest non-inline element, which moving it does
   * not change.
   */
  forget(nums: Iterable<number>): void {
    for (const num of nums) this.nodes.delete(num);
  }

  /** Every element read so far, by object number. */
  *readNodes(): Generator<[number, ElementNode]> {
    for (const [num, node] of this.nodes) if (node) yield [num, node];
  }

  private ownLang(body: string): string | null {
    const value = this.pdf.resolve(body, "Lang");
    return (value === null ? null : decodeTextString(value.trim())) || null;
  }

  /** Follow /RoleMap (ISO 32000-1 14.8.4) until a type it does not remap. */
  private applyRoleMap(type: string): string {
    let current = type;
    const seen = new Set<string>();
    while (this.roleMap && !seen.has(current)) {
      seen.add(current);
      const mapped = this.pdf.dictName(this.roleMap, current);
      if (mapped === null) break;
      current = mapped;
    }
    return current;
  }
}
