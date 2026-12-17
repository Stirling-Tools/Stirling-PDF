import { HttpError } from "./httpError.js";
import type { RunInfo, StirlingDocument, ValidationResult } from "./types.js";

const MAX_LISTED = 5;

export function schemaNotes(check: ValidationResult): string[] {
  if (check.valid) return [];
  const listed = check.errors.slice(0, MAX_LISTED).map((e) => `Schema check: ${e}`);
  const more = check.errors.length - listed.length;
  return more > 0 ? [...listed, `Schema check: ${more} more issue(s)`] : listed.length ? listed : ["Schema check failed"];
}

// Never fails the demo: an invalid result is returned with warnings in run.notes.
export function annotateResult(
  raw: unknown,
  validate: (doc: unknown) => ValidationResult,
  defaults: { mode: string; runtime: string },
): StirlingDocument {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpError(502, "The parser returned something that is not a document");
  }
  const doc = raw as StirlingDocument;
  const notes = schemaNotes(validate(doc));
  const run: RunInfo = typeof doc.run === "object" && doc.run ? doc.run : {};
  run.mode ??= defaults.mode;
  run.runtime ??= defaults.runtime;
  run.notes = [...(Array.isArray(run.notes) ? run.notes : []), ...notes];
  doc.run = run;
  return doc;
}
