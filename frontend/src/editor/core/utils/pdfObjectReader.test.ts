import { webcrypto } from "node:crypto";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  PdfFileReader,
  PdfStructureError,
  appendIncrementalUpdate,
  aesCbcDecrypt,
  aesCbcEncryptRaw,
  aesCbcDecryptRaw,
  md5,
  padPkcs7,
  rc4,
  scanDictEntries,
  toHex,
} from "@editor/utils/pdfObjectReader";

const subtle = webcrypto.subtle;

function bytes(...values: number[]): Uint8Array {
  return Uint8Array.from(values);
}

describe("pdfObjectReader crypto", () => {
  it("matches the RFC 1321 MD5 vectors", () => {
    expect(toHex(md5(new Uint8Array(0)))).toBe(
      "d41d8cd98f00b204e9800998ecf8427e",
    );
    expect(toHex(md5(new TextEncoder().encode("abc")))).toBe(
      "900150983cd24fb0d6963f7d28e17f72",
    );
    expect(toHex(md5(new TextEncoder().encode("message digest")))).toBe(
      "f96b697d7cb7938d525a2f31aaf161d0",
    );
  });

  it("matches the RC4 test vector", () => {
    // Key "Key", plaintext "Plaintext" (RC4 known-answer vector).
    expect(
      toHex(
        rc4(
          new TextEncoder().encode("Key"),
          bytes(0x50, 0x6c, 0x61, 0x69, 0x6e, 0x74, 0x65, 0x78, 0x74),
        ),
      ),
    ).toBe("bbf316e8d940af0ad3");
  });

  it("matches WebCrypto AES-CBC for 128-bit keys", async () => {
    await crossCheck(16);
  });

  it("matches WebCrypto AES-CBC for 256-bit keys", async () => {
    await crossCheck(32);
  });

  async function crossCheck(keyLength: number): Promise<void> {
    const key = Uint8Array.from(
      { length: keyLength },
      (_, i) => (i * 7 + 3) & 0xff,
    );
    const iv = Uint8Array.from({ length: 16 }, (_, i) => (i * 13 + 1) & 0xff);
    const plain = Uint8Array.from(
      { length: 48 },
      (_, i) => (i * 29 + 5) & 0xff,
    );

    const cryptoKey = await subtle.importKey(
      "raw",
      key,
      { name: "AES-CBC" },
      false,
      ["encrypt", "decrypt"],
    );
    const reference = new Uint8Array(
      await subtle.encrypt({ name: "AES-CBC", iv }, cryptoKey, plain),
    );

    // WebCrypto pads the input; the raw block layer must agree once the
    // plaintext carries the same PKCS#7 padding.
    const mine = aesCbcEncryptRaw(key, iv, padPkcs7(plain));
    expect(toHex(mine)).toBe(toHex(reference));

    // And the decrypt side must recover exactly the padded plaintext.
    expect(toHex(aesCbcDecryptRaw(key, iv, reference))).toBe(
      toHex(padPkcs7(plain)),
    );

    // The PDF string/stream convention is an IV prefix plus PKCS#7 padding.
    const payload = new Uint8Array(16 + reference.length);
    payload.set(iv);
    payload.set(reference, 16);
    expect(toHex(aesCbcDecrypt(key, payload))).toBe(toHex(plain));
  }
});

describe("pdfObjectReader streams and trailers", () => {
  function buildPdf(objects: string[]): Uint8Array {
    const encoder = new TextEncoder();
    const header = "%PDF-1.4\n";
    let body = "";
    const offsets: number[] = [];
    objects.forEach((object, index) => {
      offsets.push(header.length + body.length);
      body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    });
    const xrefOffset = header.length + body.length;
    const entries = offsets
      .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
      .join("");
    const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}`;
    const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    return encoder.encode(header + body + xref + trailer);
  }

  it("strips the EOL before endstream when /Length is indirect", async () => {
    const reader = await PdfFileReader.open(
      buildPdf([
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [] /Count 0 >>",
        "<< /Length 4 0 R >>\nstream\nHELLO\nendstream",
        "5",
      ]),
    );
    const parsed = await reader.getParsed(3);

    expect(parsed?.value.kind).toBe("stream");
    if (parsed?.value.kind === "stream") {
      expect(await reader.streamBytes(parsed.value)).toEqual(
        new TextEncoder().encode("HELLO"),
      );
    }
  });

  it("keeps /Info and /Encrypt in an appended trailer", () => {
    const output = appendIncrementalUpdate(new Uint8Array(0), [], {
      size: 6,
      root: { num: 1, gen: 0 },
      prev: 0,
      id: null,
      info: { num: 4, gen: 0 },
      encrypt: { kind: "ref", ref: { num: 5, gen: 0 } },
    });
    const text = new TextDecoder().decode(output);

    expect(text).toContain("/Info 4 0 R");
    expect(text).toContain("/Encrypt 5 0 R");
  });
});

function buildXrefStreamPdf(options: {
  w?: string;
  index?: string;
  size?: number;
  streamBytes?: Uint8Array;
  filter?: boolean;
  dictExtra?: string;
}): Uint8Array {
  const encoder = new TextEncoder();
  const header = encoder.encode("%PDF-1.5\n");
  const offset = header.length;
  const streamBytes = options.streamBytes ?? new Uint8Array([1, 0, 0, 0]);
  const dict = encoder.encode(
    `1 0 obj\n<< /Type /XRef /Size ${options.size ?? 2} /W ${options.w ?? "[1 2 1]"} ` +
      `/Index ${options.index ?? "[0 2]"} ${
        options.filter ? "/Filter /FlateDecode " : ""
      }/Length ${streamBytes.length}${options.dictExtra ? ` ${options.dictExtra} ` : ""}>>\nstream\n`,
  );
  const suffix = encoder.encode(
    `\nendstream\nendobj\nstartxref\n${offset}\n%%EOF\n`,
  );
  const output = new Uint8Array(
    header.length + dict.length + streamBytes.length + suffix.length,
  );
  output.set(header, 0);
  output.set(dict, header.length);
  output.set(streamBytes, header.length + dict.length);
  output.set(suffix, header.length + dict.length + streamBytes.length);
  return output;
}

describe("pdfObjectReader xref stream bounds", () => {
  it("parses a valid W/Index xref stream", async () => {
    const reader = await PdfFileReader.open(
      buildXrefStreamPdf({
        w: "[1 2 1]",
        index: "[0 2]",
        size: 2,
        streamBytes: new Uint8Array([0, 0, 0, 0, 1, 0, 9, 0]),
        dictExtra: "/Root 1 0 R",
      }),
    );

    expect(reader.root).toEqual({ num: 1, gen: 0 });
    expect(reader.maxObjectNum).toBe(1);
  });

  it.each([
    "[0 0 0]",
    "[-1 0 0]",
    "[1 0]",
    "[1 0 0 0]",
    "[9 0 0]",
    "[1.5 0 0]",
    "[1 nope 0]",
  ])("rejects an invalid /W array %s", async (w) => {
    await expect(
      PdfFileReader.open(
        buildXrefStreamPdf({ w, streamBytes: new Uint8Array(0) }),
      ),
    ).rejects.toThrow(PdfStructureError);
  });

  it("rejects a huge /Index count instead of looping over it", async () => {
    await expect(
      PdfFileReader.open(
        buildXrefStreamPdf({
          w: "[1 0 0]",
          index: "[0 1000000000]",
          size: 2,
          streamBytes: new Uint8Array([1]),
        }),
      ),
    ).rejects.toThrow(/entry count exceeds/);
  });

  it("rejects negative or malformed /Index values", async () => {
    await expect(
      PdfFileReader.open(
        buildXrefStreamPdf({
          index: "[0 1 -1 1]",
          streamBytes: new Uint8Array(8),
        }),
      ),
    ).rejects.toThrow(/Index/);
    await expect(
      PdfFileReader.open(buildXrefStreamPdf({ index: "[0 1 2]" })),
    ).rejects.toThrow(/odd length/);
  });

  it("rejects nested values past the depth limit", () => {
    const nested = `${"[".repeat(200)}${"]".repeat(200)}`;
    const bytes = new TextEncoder().encode(`<< /Deep ${nested} >>`);

    expect(() => scanDictEntries(bytes, 0)).toThrow(/nesting/);
  });

  it("rejects a deflate stream that expands past the output cap", async () => {
    const expanded = new Uint8Array(64 * 1024 * 1024 + 1);
    const compressed = new Uint8Array(deflateSync(expanded));

    await expect(
      PdfFileReader.open(
        buildXrefStreamPdf({
          w: "[1 0 0]",
          index: "[0 1]",
          size: 1,
          streamBytes: compressed,
          filter: true,
        }),
      ),
    ).rejects.toThrow(/decompressed stream exceeds/);
  });
});
