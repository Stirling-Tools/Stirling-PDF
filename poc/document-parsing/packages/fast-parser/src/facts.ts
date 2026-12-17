// PDF-native facts read without models: metadata, outline, labels, forms, attachments, links, hidden text.
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api.js';
import { toBox, transformRect, type Rect } from './geometry.js';
import { isWhite } from './oplist.js';
import type { PageScan } from './page.js';
import { loadPdfJs } from './pdfjs.js';
import type { AnnotationFact, AttachmentFact, Box, Facts, FormFieldFact, HiddenTextFact, HiddenTextReason, OutlineEntry } from './types.js';

type Annot = Record<string, unknown>;

function annotBox(a: Annot, scan: PageScan): Box | undefined {
  const r = a.rect as number[] | undefined;
  if (!r || r.length !== 4) return undefined;
  return toBox(transformRect(scan.view, { x0: r[0], y0: r[1], x1: r[2], y1: r[3] }), scan.width, scan.height);
}

async function pageOfDest(doc: PDFDocumentProxy, dest: unknown): Promise<number | null> {
  try {
    const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(explicit) || explicit.length === 0) return null;
    const target = explicit[0];
    if (typeof target === 'number') return target + 1;
    return (await doc.getPageIndex(target)) + 1;
  } catch {
    return null;
  }
}

async function readOutline(doc: PDFDocumentProxy): Promise<OutlineEntry[]> {
  const out: OutlineEntry[] = [];
  const walk = async (items: Array<{ title: string; dest: unknown; url: string | null; items: unknown[] }>, level: number) => {
    for (const item of items) {
      const entry: OutlineEntry = { title: item.title, level, page: await pageOfDest(doc, item.dest) };
      if (item.url) entry.url = item.url;
      out.push(entry);
      if (item.items?.length) await walk(item.items as never, level + 1);
    }
  };
  await walk(((await doc.getOutline()) ?? []) as never, 1);
  return out;
}

async function readMetadata(doc: PDFDocumentProxy): Promise<Facts['metadata']> {
  const pdfjs = await loadPdfJs();
  const { info } = (await doc.getMetadata()) as { info: Record<string, unknown> };
  const str = (k: string) => (typeof info[k] === 'string' && info[k] ? (info[k] as string) : undefined);
  const date = (k: string) => {
    const raw = str(k);
    const parsed = raw ? pdfjs.PDFDateString.toDateObject(raw) : null;
    return parsed ? parsed.toISOString() : raw;
  };
  const meta: Facts['metadata'] = {
    title: str('Title'),
    author: str('Author'),
    subject: str('Subject'),
    keywords: str('Keywords'),
    creator: str('Creator'),
    producer: str('Producer'),
    created: date('CreationDate'),
    modified: date('ModDate'),
    pdfVersion: str('PDFFormatVersion'),
  };
  return Object.fromEntries(Object.entries(meta).filter(([, v]) => v !== undefined));
}

function fieldType(a: Annot): string {
  switch (a.fieldType) {
    case 'Tx':
      return 'text';
    case 'Btn':
      return a.checkBox ? 'checkbox' : a.radioButton ? 'radio' : 'button';
    case 'Ch':
      return a.combo ? 'combobox' : 'listbox';
    case 'Sig':
      return 'signature';
    default:
      return String(a.fieldType ?? 'unknown');
  }
}

function fieldValue(a: Annot, type: string): FormFieldFact['value'] {
  const v = a.fieldValue;
  if (type === 'checkbox') return v !== undefined && v !== null && v !== 'Off' && v !== '';
  if (type === 'radio') return typeof v === 'string' && v !== 'Off' ? v : null;
  if (Array.isArray(v)) return v.map(String);
  return v === undefined || v === null ? null : String(v);
}

async function readAttachments(doc: PDFDocumentProxy, scans: PageScan[]): Promise<AttachmentFact[]> {
  const out: AttachmentFact[] = [];
  const raw = (await doc.getAttachments()) as unknown;
  const entries: Array<[string, Record<string, unknown>]> =
    raw instanceof Map ? [...raw.entries()] : raw && typeof raw === 'object' ? Object.entries(raw as Record<string, Record<string, unknown>>) : [];
  for (const [id, att] of entries) {
    let content = att.content as Uint8Array | null | undefined;
    if (content === undefined) {
      try {
        content = await (doc as unknown as { getAttachmentContent(id: string): Promise<Uint8Array | null> }).getAttachmentContent(id);
      } catch {
        content = null;
      }
    }
    const fact: AttachmentFact = { name: String(att.filename ?? id), size: content ? content.length : null };
    if (att.description) fact.description = String(att.description);
    out.push(fact);
  }
  for (const scan of scans) {
    for (const a of scan.annotations) {
      const file = a.file as { filename?: string; content?: Uint8Array } | undefined;
      if (a.subtype === 'FileAttachment' && file) out.push({ name: String(file.filename ?? 'attachment'), size: file.content?.length ?? null });
    }
  }
  return out;
}

const WHITE_HIDDEN_MODES = new Set([0, 2, 4, 6]);

/** Text a reader cannot see: invisible render mode, off the page, under 1pt, or white on white. */
export function hiddenText(scan: PageScan): HiddenTextFact[] {
  const out: HiddenTextFact[] = [];
  const { bounds } = scan;
  let lastRun: (typeof scan.ops.runs)[number] | undefined;
  for (const run of scan.ops.runs) {
    const r = run.rect;
    const offPage = r.x1 < bounds.x0 || r.x0 > bounds.x1 || r.y1 < bounds.y0 || r.y0 > bounds.y1;
    const under = (q: Rect) => q.x0 <= r.x0 && q.x1 >= r.x1 && q.y0 <= r.y0 && q.y1 >= r.y1;
    const onColour = scan.ops.filled.some((f) => !isWhite(f.color) && under(f.rect)) || scan.ops.images.some(under);
    // Geometry first: off-page or tiny text is reported as such even when also invisible.
    let reason: HiddenTextReason | null = null;
    if (offPage) reason = 'offpage';
    else if (run.size <= 1) reason = 'tiny';
    else if (run.mode === 3 || run.mode === 7) reason = 'invisible';
    else if (isWhite(run.color) && WHITE_HIDDEN_MODES.has(run.mode) && !onColour) reason = 'white';
    if (!reason) continue;
    const last = out[out.length - 1];
    const lastRect = lastRun?.rect;
    lastRun = run;
    const adjacent = lastRect !== undefined && Math.abs(r.y0 - lastRect.y0) <= 2.5 * Math.max(run.size, 1);
    if (last && last.reason === reason && adjacent && last.text.length < 500) {
      last.text = `${last.text} ${run.text.trim()}`.trim();
      continue;
    }
    const fact: HiddenTextFact = { page: scan.page, reason, text: run.text.trim() };
    if (!offPage) fact.box = toBox(r, scan.width, scan.height);
    out.push(fact);
  }
  return scanned(scan) ? collapseOcrLayer(out) : out;
}

function scanned(scan: PageScan): boolean {
  const pageArea = scan.width * scan.height;
  return scan.ops.images.some((r) => (r.x1 - r.x0) * (r.y1 - r.y0) > 0.6 * pageArea);
}

/** On a scanned page invisible text is the OCR layer, so it becomes one summary warning. */
function collapseOcrLayer(facts: HiddenTextFact[]): HiddenTextFact[] {
  const invisible = facts.filter((f) => f.reason === 'invisible');
  if (invisible.length === 0) return facts;
  const text = invisible.map((f) => f.text).join(' ');
  const summary: HiddenTextFact = {
    page: invisible[0].page,
    reason: 'invisible',
    text: text.length > 200 ? `${text.slice(0, 200)}...` : text,
    note: 'invisible text over a full-page image: likely an OCR text layer',
  };
  return [summary, ...facts.filter((f) => f.reason !== 'invisible')];
}

export async function collectFacts(doc: PDFDocumentProxy, scans: PageScan[]): Promise<Facts> {
  const formFields: FormFieldFact[] = [];
  const links: AnnotationFact[] = [];
  const annotations: AnnotationFact[] = [];
  const seen = new Set<string>();
  for (const scan of scans) {
    for (const a of scan.annotations) {
      const box = annotBox(a, scan);
      if (a.subtype === 'Widget' && a.fieldName) {
        const type = fieldType(a);
        const key = `${a.fieldName}:${scan.page}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const f: FormFieldFact = { name: String(a.fieldName), type, value: fieldValue(a, type), page: scan.page };
        if (box) f.box = box;
        if (a.readOnly) f.readOnly = true;
        if (a.required) f.required = true;
        formFields.push(f);
      } else if (a.subtype === 'Link') {
        const link: AnnotationFact = { page: scan.page, subtype: 'Link' };
        if (box) link.box = box;
        const url = (a.url ?? a.unsafeUrl) as string | undefined;
        if (url) link.url = url;
        else if (a.dest !== undefined) link.dest = await pageOfDest(doc, a.dest);
        links.push(link);
      } else if (a.subtype && a.subtype !== 'Popup') {
        const note: AnnotationFact = { page: scan.page, subtype: String(a.subtype) };
        if (box) note.box = box;
        const contents = (a.contentsObj as { str?: string } | undefined)?.str;
        if (contents) note.contents = contents;
        annotations.push(note);
      }
    }
  }
  const signatureFields = formFields.filter((f) => f.type === 'signature').map((f) => ({ name: f.name, page: f.page, ...(f.box ? { box: f.box } : {}) }));
  return {
    metadata: await readMetadata(doc),
    pageCount: doc.numPages,
    outline: await readOutline(doc),
    pageLabels: await doc.getPageLabels(),
    formFields,
    attachments: await readAttachments(doc, scans),
    links,
    annotations,
    signatures: { present: signatureFields.length > 0, fields: signatureFields },
    hiddenText: scans.flatMap(hiddenText),
    tagged: await isTagged(doc),
  };
}

export async function isTagged(doc: PDFDocumentProxy): Promise<boolean> {
  try {
    const mark = (await doc.getMarkInfo()) as unknown;
    const marked = mark instanceof Map ? mark.get('Marked') : (mark as { Marked?: boolean } | null)?.Marked;
    if (marked) return true;
    const page = await doc.getPage(1);
    return (await page.getStructTree()) !== null;
  } catch {
    return false;
  }
}
