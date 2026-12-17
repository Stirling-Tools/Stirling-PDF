// The one seam to the fast parser package.
import * as impl from "@stirling-poc/fast-parser";
import type { FastParserApi, StirlingDocument, ValidationResult } from "./types.js";

export function normalizeValidation(raw: unknown): ValidationResult {
  if (typeof raw === "boolean") return { valid: raw, errors: [] };
  const r = (raw ?? {}) as { valid?: boolean; ok?: boolean; errors?: unknown };
  const list = Array.isArray(r.errors) ? r.errors : [];
  const errors = list.map((e) => {
    if (typeof e === "string") return e;
    const err = e as { instancePath?: string; message?: string };
    return `${err.instancePath || "/"} ${err.message ?? "invalid"}`.trim();
  });
  return { valid: Boolean(r.valid ?? r.ok ?? errors.length === 0), errors };
}

export const fastParser: FastParserApi = {
  parsePdf: (data) => impl.parsePdf(data) as unknown as Promise<StirlingDocument>,
  validate: (doc) => normalizeValidation(impl.validate(doc)),
};
