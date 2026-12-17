import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { FIXTURE } from "./fixture";

const schema = JSON.parse(readFileSync(new URL("../../../spec/stirling-document.schema.json", import.meta.url), "utf8"));

describe("fixture", () => {
  it("is valid against the spec, so tests exercise real shapes", () => {
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const validate = ajv.compile(schema);
    const ok = validate(FIXTURE);
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });
});
