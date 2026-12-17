// Loose view of the spec document: the gateway only touches run and pages.
export interface StirlingDocument {
  schema: "stirling.document";
  version: string;
  pages: Array<Record<string, unknown> & { page: number }>;
  blocks: Array<Record<string, unknown>>;
  run?: RunInfo;
  [key: string]: unknown;
}

export interface RunInfo {
  mode?: string;
  runtime?: string;
  engines?: string[];
  totalMs?: number;
  notes?: string[];
  [key: string]: unknown;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export interface FastParserApi {
  parsePdf(data: Uint8Array): Promise<StirlingDocument>;
  validate(doc: unknown): ValidationResult;
}
