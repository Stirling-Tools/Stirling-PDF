import { describe, expect, it } from "vitest";
import { parseContentDispositionFilename as parse } from "@editor/services/shareBundleUtils";

describe("parseContentDispositionFilename", () => {
  it("prefers filename* over the ASCII fallback", () => {
    expect(
      parse(
        `attachment; filename="__.pdf"; filename*=UTF-8''%E5%90%88%E5%90%8C.pdf`,
      ),
    ).toBe("合同.pdf");
  });

  it("does not read parameters from inside a quoted filename", () => {
    expect(parse(`attachment; filename="filename*=UTF-8''x.pdf"`)).toBe(
      "filename*=UTF-8''x.pdf",
    );
    expect(parse(`attachment; filename="a; filename*=UTF-8''x.pdf"`)).toBe(
      "a; filename*=UTF-8''x.pdf",
    );
    expect(
      parse(
        `attachment; filename="filename*=UTF-8''x.pdf"; filename*=UTF-8''filename%2A%3DUTF-8%27%27x.pdf`,
      ),
    ).toBe("filename*=UTF-8''x.pdf");
  });

  it("unescapes quoted-string pairs", () => {
    expect(parse(`attachment; filename="a\\"b\\\\c.pdf"`)).toBe('a"b\\c.pdf');
  });

  it("falls back to filename when filename* cannot be decoded", () => {
    expect(
      parse(`attachment; filename="a.pdf"; filename*=UTF-8''%E5.pdf`),
    ).toBe("a.pdf");
  });

  it("returns null without a usable filename", () => {
    expect(parse(undefined)).toBeNull();
    expect(parse("attachment")).toBeNull();
    expect(parse(`attachment; filename=""`)).toBeNull();
  });
});
