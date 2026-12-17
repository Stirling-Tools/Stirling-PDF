import type { FormFieldFact } from "../facts";
import { extract, type ExtractSchema, type Extracted } from "./extractor";
import type { StirlingDocument } from "../../types";

// Property names are the form's own field names, so the extracted record drops straight in.
export const SUPPLIER_SCHEMA: ExtractSchema = {
  title: "Supplier details for the onboarding form",
  type: "object",
  properties: {
    company_name: { type: "string", format: "organisation", "x-aliases": ["supplier", "company"] },
    postcode: { type: "string", format: "postcode" },
    contact_email: { type: "string", format: "email", "x-aliases": ["email"] },
    contact_phone: { type: "string", format: "phone", "x-aliases": ["phone", "tel"] },
  },
};

export interface PrefillRow {
  field: string;
  before: unknown;
  after: string;
  source: Extracted | null;
}

// Text fields the source does not cover are cleared so no stale value survives; checkboxes and signatures stay.
export function prefillPlan(source: StirlingDocument, formFields: FormFieldFact[]): PrefillRow[] {
  const found = new Map(extract(source, SUPPLIER_SCHEMA).filter((r): r is Extracted => r.value !== null).map((r) => [r.name, r]));
  return formFields
    .filter((f) => f.type === "text" || f.type === "combobox")
    .map((f) => {
      const src = found.get(f.name) ?? null;
      return { field: f.name, before: f.value, after: src ? String(src.value) : "", source: src };
    });
}
