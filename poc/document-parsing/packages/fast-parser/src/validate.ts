import { Ajv2020 } from 'ajv/dist/2020.js';
import type { ValidateFunction } from 'ajv';
import { stirlingDocumentSchema } from './generated/schema.js';

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

let compiled: ValidateFunction | null = null;

function validator(): ValidateFunction {
  if (!compiled) {
    const ajv = new Ajv2020({ allErrors: true, strict: false, allowUnionTypes: true });
    compiled = ajv.compile(stirlingDocumentSchema);
  }
  return compiled as ValidateFunction;
}

export const schema = stirlingDocumentSchema;

export function validate(doc: unknown): ValidationResult {
  const fn = validator();
  const valid = fn(doc) as boolean;
  const errors = (fn.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? 'invalid'}`);
  return { valid, errors };
}
