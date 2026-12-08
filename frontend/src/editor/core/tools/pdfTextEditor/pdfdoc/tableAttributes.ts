/**
 * A structure element's Table attributes (ISO 32000-1 14.8.5.7): the attribute
 * object with /O /Table among its /A, which holds /Scope, /RowSpan and
 * /ColSpan.
 */
import {
  arrayItems,
  dictKeys,
  referencedObject,
  removeDictEntry,
  setDictEntry,
  type RawPdf,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import {
  isHeaderScope,
  type HeaderScope,
} from "@editor/tools/pdfTextEditor/model/tableTags";

export interface TableAttributes {
  scope: HeaderScope | null;
  rowSpan: number;
  colSpan: number;
}

/** What to change: an absent key is left alone, a null scope removed, a span of 1 removed. */
export type TableAttributeChanges = Partial<TableAttributes>;

type Body = (num: number) => string | null;

interface AttributeItem {
  /** The item as written: a reference, a dictionary or a revision number. */
  text: string;
  /** The dictionary it is or refers to; null for a revision number or an unreadable one. */
  dict: string | null;
}

export function readTableAttributes(
  pdf: RawPdf,
  body: Body,
  element: string,
): TableAttributes {
  const table = attributeItems(pdf, body, element).find(
    (item) => item.dict !== null && isTableOwned(pdf, item.dict),
  )?.dict;
  const span = (key: string) => {
    const value = table ? pdf.dictInt(table, key) : null;
    return value !== null && value > 0 ? value : 1;
  };
  const scope = table ? pdf.dictName(table, "Scope") : null;
  return {
    scope: isHeaderScope(scope) ? scope : null,
    rowSpan: span("RowSpan"),
    colSpan: span("ColSpan"),
  };
}

/**
 * The element's body with `changes` made to its Table attributes. The /A
 * written is a copy, never the attribute objects it referred to: the file
 * may share one among many cells. Null when the body is not a dictionary.
 */
export function withTableAttributes(
  pdf: RawPdf,
  body: Body,
  element: string,
  changes: TableAttributeChanges,
): string | null {
  const items = attributeItems(pdf, body, element);
  let at = items.findIndex(
    (item) => item.dict !== null && isTableOwned(pdf, item.dict),
  );
  if (at < 0) {
    items.push({ text: "", dict: "<< /O /Table >>" });
    at = items.length - 1;
  }
  const table = changedTable(items[at].dict!, changes);
  if (table === null) return null;
  const owned = dictKeys(table)?.filter((key) => key !== "O") ?? [];
  if (owned.length === 0) dropItem(items, at);
  else items[at] = { text: table, dict: table };
  return writeItems(element, items);
}

/** The element's body with no Table attributes, its other attribute objects kept. */
export function withoutTableAttributes(
  pdf: RawPdf,
  body: Body,
  element: string,
): string | null {
  const items = attributeItems(pdf, body, element);
  const at = items.findIndex(
    (item) => item.dict !== null && isTableOwned(pdf, item.dict),
  );
  if (at < 0) return element;
  dropItem(items, at);
  return writeItems(element, items);
}

function dropItem(items: AttributeItem[], at: number): void {
  // A revision number counts the attribute object before it (14.8.5.2).
  const revision = /^\d+$/.test(items[at + 1]?.text ?? "");
  items.splice(at, revision ? 2 : 1);
}

function writeItems(element: string, items: AttributeItem[]): string | null {
  const written = items.map((item) => item.text);
  if (written.length === 0) return removeDictEntry(element, "A");
  return setDictEntry(
    element,
    "A",
    written.length === 1 ? written[0] : `[${written.join(" ")}]`,
  );
}

/** A Table attribute dictionary for a new element; empty when it needs none. */
export function tableAttributeEntry(attributes: TableAttributes): string {
  const table = changedTable("<< /O /Table >>", attributes);
  const owned = table ? dictKeys(table)?.filter((key) => key !== "O") : [];
  return table && owned?.length ? ` /A ${table}` : "";
}

function changedTable(
  table: string,
  changes: TableAttributeChanges,
): string | null {
  let out: string | null = table;
  if (changes.scope !== undefined) {
    out =
      changes.scope === null
        ? removeDictEntry(out, "Scope")
        : setDictEntry(out, "Scope", `/${changes.scope}`);
  }
  for (const key of ["rowSpan", "colSpan"] as const) {
    const value = changes[key];
    if (out === null || value === undefined) continue;
    const name = key === "rowSpan" ? "RowSpan" : "ColSpan";
    out =
      value > 1
        ? setDictEntry(out, name, String(value))
        : removeDictEntry(out, name);
  }
  return out;
}

function isTableOwned(pdf: RawPdf, dict: string): boolean {
  return pdf.dictName(dict, "O") === "Table";
}

/** The element's /A as items, each attribute object read through its reference. */
function attributeItems(
  pdf: RawPdf,
  body: Body,
  element: string,
): AttributeItem[] {
  const span = pdf.valueSpan(element, "A");
  if (!span) return [];
  const read = (text: string): AttributeItem => {
    const ref = referencedObject(text);
    const dict = ref === null ? text : body(ref);
    return {
      text,
      dict: dict?.trimStart().startsWith("<<") ? dict.trim() : null,
    };
  };
  const direct = span.text.trim();
  const ref = referencedObject(direct);
  const resolved = ref === null ? direct : (body(ref)?.trim() ?? direct);
  if (!resolved.startsWith("[")) return [read(direct)];
  return (arrayItems(resolved) ?? []).map((item) => read(item.text));
}
