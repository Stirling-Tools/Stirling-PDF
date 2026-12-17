export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type BlockType =
  | "title"
  | "heading"
  | "paragraph"
  | "list_item"
  | "table"
  | "figure"
  | "caption"
  | "page_header"
  | "page_footer"
  | "page_number"
  | "footnote"
  | "formula"
  | "code"
  | "key_value"
  | "signature"
  | "checkbox"
  | "form_field"
  | "other";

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
  confidence?: number | null;
  engine?: string;
  boxSource?: "engine" | "matched" | "none";
}

export interface PageInfo {
  page: number;
  width: number;
  height: number;
  rotation?: 0 | 90 | 180 | 270;
  engine: string;
  textLayer?: "native" | "ocr" | "none";
  confidence?: number | null;
  route?: string;
  ms?: number;
}

export interface Citation {
  block?: string;
  cell?: unknown;
  page?: number;
}

export interface ExtractedField {
  value: unknown;
  confidence?: number | null;
  citations?: Citation[];
}

export interface RunInfo {
  mode?: string;
  runtime?: string;
  engines?: string[];
  totalMs?: number;
  notes?: string[];
  compare?: { orders?: Record<string, unknown>; [key: string]: unknown };
  [key: string]: unknown;
}

export interface StirlingDocument {
  schema: "stirling.document";
  version: string;
  source?: { file?: string; pageCount?: number };
  pages: PageInfo[];
  blocks: Block[];
  extra?: Record<string, unknown>;
  facts?: Record<string, unknown>;
  fields?: Record<string, ExtractedField>;
  run?: RunInfo;
}

export interface Sample {
  id: string;
  title: string;
  description: string;
  tags: string[];
  pages: number | null;
  bestModes?: string[];
}

export interface ModeCapability {
  id: string;
  available: boolean;
  reason?: string;
  runtimes: string[];
}

export interface ModelInfo {
  id: string;
  group?: string;
  licence?: string;
  sizeMb?: number | null;
  runtime?: string;
  present?: boolean | null;
}

export interface FeatureCapability {
  available: boolean;
  reason?: string;
  model?: string;
}

export interface Capabilities {
  modes: ModeCapability[];
  models: ModelInfo[];
  features?: Record<string, FeatureCapability>;
  engine?: { url: string; reachable: boolean; error?: string };
}

export type ModeId = "fast" | "layout" | "order" | "tables" | "ocr" | "forms" | "vision" | "docling" | "auto";
export type Runtime = "browser" | "server";
export type LayoutModel = "heron" | "pp";
export type ColorBy = "type" | "engine" | "confidence";

export interface RunSettings {
  mode: ModeId;
  runtime: Runtime;
  layoutModel: LayoutModel;
}

// A place to scroll to and flash: a block, or a raw region on a page.
export interface FocusTarget {
  page: number;
  box?: Box;
  blockId?: string;
  nonce: number;
}
