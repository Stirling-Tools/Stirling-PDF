// Types for spec/stirling-document.schema.json plus the fast parser's own facts and page check.

export type Score = number | null;

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type BlockType =
  | 'title'
  | 'heading'
  | 'paragraph'
  | 'list_item'
  | 'table'
  | 'figure'
  | 'caption'
  | 'page_header'
  | 'page_footer'
  | 'page_number'
  | 'footnote'
  | 'formula'
  | 'code'
  | 'key_value'
  | 'signature'
  | 'checkbox'
  | 'form_field'
  | 'other';

export interface Cell {
  row: number;
  col: number;
  rowSpan?: number;
  colSpan?: number;
  header?: boolean;
  text: string;
  box?: Box;
}

export interface Block {
  id: string;
  type: BlockType;
  level?: number;
  page: number;
  order: number;
  text: string;
  box?: Box;
  path?: string[];
  cells?: Cell[];
  confidence?: Score;
  engine?: string;
  boxSource?: 'engine' | 'matched' | 'none';
}

export interface Page {
  page: number;
  width: number;
  height: number;
  rotation?: 0 | 90 | 180 | 270;
  engine: string;
  textLayer?: 'native' | 'ocr' | 'none';
  confidence?: Score;
  route?: string;
  ms?: number;
}

export interface Citation {
  block: string;
  cell?: { row: number; col: number };
  page: number;
}

export interface Field {
  value: string;
  confidence: Score;
  citations: Citation[];
}

export interface Run {
  mode: string;
  runtime: 'browser' | 'node' | 'server';
  engines: string[];
  totalMs: number;
  notes?: string[];
  compare?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface StirlingDocument {
  schema: 'stirling.document';
  version: string;
  source?: { file?: string; pageCount?: number };
  pages: Page[];
  blocks: Block[];
  extra?: Record<string, unknown>;
  facts?: Facts;
  fields?: Record<string, Field>;
  run?: Run;
}

export interface PageCheck {
  page: number;
  hasText: boolean;
  charCount: number;
  imageCoverage: number;
  garbledRatio: number;
  ruledLines: number;
  columns: number;
  likelyTable: boolean;
  likelyForm: boolean;
  likelyScan: boolean;
  tagged: boolean;
}

export interface OutlineEntry {
  title: string;
  level: number;
  page: number | null;
  url?: string;
}

export interface FormFieldFact {
  name: string;
  type: string;
  value: string | boolean | string[] | null;
  page: number;
  box?: Box;
  readOnly?: boolean;
  required?: boolean;
}

export interface AttachmentFact {
  name: string;
  size: number | null;
  description?: string;
}

export interface AnnotationFact {
  page: number;
  subtype: string;
  box?: Box;
  url?: string;
  dest?: string | number | null;
  contents?: string;
}

export interface SignatureFact {
  name: string;
  page: number;
  box?: Box;
}

export type HiddenTextReason = 'invisible' | 'white' | 'offpage' | 'tiny';

export interface HiddenTextFact {
  page: number;
  reason: HiddenTextReason;
  text: string;
  box?: Box;
  note?: string;
}

export interface Facts {
  metadata: {
    title?: string;
    author?: string;
    subject?: string;
    keywords?: string;
    creator?: string;
    producer?: string;
    created?: string;
    modified?: string;
    pdfVersion?: string;
  };
  pageCount: number;
  outline: OutlineEntry[];
  pageLabels: string[] | null;
  formFields: FormFieldFact[];
  attachments: AttachmentFact[];
  links: AnnotationFact[];
  annotations: AnnotationFact[];
  signatures: { present: boolean; fields: SignatureFact[] };
  hiddenText: HiddenTextFact[];
  tagged: boolean;
}
