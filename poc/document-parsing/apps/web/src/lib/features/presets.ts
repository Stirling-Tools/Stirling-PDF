import type { ExtractSchema } from "./extractor";

export interface Preset {
  id: string;
  label: string;
  sample: string;
  schema: ExtractSchema;
}

// Plain JSON Schema; x-aliases are the labels a buyer would type, the matcher has no sample-specific code.
export const PRESETS: Preset[] = [
  {
    id: "invoice",
    label: "Invoice",
    sample: "invoice",
    schema: {
      title: "Invoice",
      type: "object",
      properties: {
        invoiceNumber: { type: "string", "x-aliases": ["invoice no", "invoice number", "invoice"] },
        invoiceDate: { type: "string", format: "date", "x-aliases": ["date", "issue date"] },
        supplier: { type: "string", format: "organisation", "x-aliases": ["supplier", "vendor", "seller"] },
        total: { type: "number", "x-aliases": ["total due", "amount due", "grand total", "total"] },
        lineItems: {
          type: "array",
          items: {
            type: "object",
            properties: {
              description: { type: "string" },
              quantity: { type: "number", "x-aliases": ["qty"] },
              unitPrice: { type: "number", "x-aliases": ["unit price", "price"] },
              amount: { type: "number" },
            },
          },
        },
      },
    },
  },
  {
    id: "form",
    label: "Onboarding form",
    sample: "form",
    schema: {
      title: "Supplier contact",
      type: "object",
      properties: {
        name: { type: "string", "x-aliases": ["contact name", "full name", "name"] },
        email: { type: "string", format: "email", "x-aliases": ["contact email", "email"] },
        consent: { type: "boolean", "x-aliases": ["accept code", "consent", "agree"] },
      },
    },
  },
  {
    id: "annual-report",
    label: "Annual report",
    sample: "annual-report",
    schema: {
      title: "Annual report",
      type: "object",
      properties: {
        revenue: { type: "number", "x-aliases": ["revenue", "turnover"] },
        year: { type: "integer", format: "year", "x-aliases": ["financial year", "year"] },
      },
    },
  },
];
