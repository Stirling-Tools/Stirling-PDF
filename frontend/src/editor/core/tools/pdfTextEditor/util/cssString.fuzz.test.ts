import fc from "fast-check";
import { describe, expect, test } from "vitest";
import { cssString } from "@editor/tools/pdfTextEditor/util/cssString";

/**
 * Text lifted from a PDF can contain quotes, backslashes, NULs and line
 * breaks; the serializer is the boundary that keeps it inside a CSS string.
 * These properties assert the boundary for arbitrary input rather than a few
 * hand-picked examples.
 */
describe("cssString property tests", () => {
  test("always emits one balanced quoted string", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        const out = cssString(text);
        expect(out.startsWith('"')).toBe(true);
        expect(out.endsWith('"')).toBe(true);
        expect(out.length).toBeGreaterThanOrEqual(2);
      }),
    );
  });

  test("never leaves an unescaped quote, backslash or control character", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        const body = cssString(text).slice(1, -1);
        let escaped = false;
        for (let i = 0; i < body.length; i++) {
          const code = body.charCodeAt(i);
          if (escaped) {
            escaped = false;
            continue;
          }
          if (body[i] === "\\") {
            escaped = true;
            continue;
          }
          expect(body[i]).not.toBe('"');
          expect(code === 0 || code === 0x7f || code < 0x20).toBe(false);
        }
        expect(escaped).toBe(false);
      }),
    );
  });
});
