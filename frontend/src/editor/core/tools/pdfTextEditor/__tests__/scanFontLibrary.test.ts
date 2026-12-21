// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@editor/services/apiClient", () => ({ default: { get } }));

import {
  SERVER_FONTS_URL,
  forgetServerFontList,
} from "@editor/tools/pdfTextEditor/util/serverFonts";
import { resetLocalFontsCache } from "@editor/tools/pdfTextEditor/util/localFonts";
import { getExternalFontBytes } from "@editor/tools/pdfTextEditor/util/externalFonts";
import {
  BUNDLED_SCAN_FONTS,
  candidateFaces,
  deviceFontsCouldCover,
  loadBundledScanFaces,
  loadDeviceScanFaces,
  loadScriptScanFaces,
  _resetScanFacesForTests,
  scanFaceCssFamily,
  scanFaces,
  scanFacesGeneration,
  scanScriptsOf,
} from "@editor/tools/pdfTextEditor/util/scanFontLibrary";
import { fontPath } from "@editor/tools/pdfTextEditor/__tests__/scanFixtures";
import { clearFontFetchCache } from "@editor/services/fontFetch";

const SERVED: Array<[family: string, style: string, file: string]> = [
  ["Carlito", "Regular", "Carlito-Regular.ttf"],
  ["Carlito", "Bold", "Carlito-Bold.ttf"],
  ["Caladea", "Regular", "Caladea-Regular.ttf"],
  ["Caladea", "Bold", "Caladea-Bold.ttf"],
  ["DejaVu Sans", "Book", "DejaVuSans.ttf"],
  ["DejaVu Sans", "Bold", "DejaVuSans-Bold.ttf"],
  ["DejaVu Sans", "Oblique", "DejaVuSans-Oblique.ttf"],
  ["DejaVu Serif", "Book", "DejaVuSerif.ttf"],
  ["DejaVu Serif", "Bold", "DejaVuSerif-Bold.ttf"],
  ["Liberation Sans", "Regular", "LiberationSans-Regular.ttf"],
  ["Liberation Sans", "Bold", "LiberationSans-Bold.ttf"],
  ["Liberation Serif", "Regular", "LiberationSerif-Regular.ttf"],
  ["Liberation Mono", "Regular", "LiberationMono-Regular.ttf"],
  ["Noto Sans JP", "Regular", "NotoSansJP-Regular.ttf"],
  ["Noto Sans SC", "Regular", "NotoSansSC-Regular.ttf"],
  ["Droid Sans Fallback Full", "Regular", "DroidSansFallbackFull.ttf"],
];

const fileBytes = new Map<string, ArrayBuffer>();

function bytesOf(file: string): ArrayBuffer {
  let bytes = fileBytes.get(file);
  if (!bytes) {
    bytes = new Uint8Array(readFileSync(fontPath(file))).buffer;
    fileBytes.set(file, bytes);
  }
  return bytes;
}

const idOf = (file: string) =>
  (SERVED.findIndex(([, , f]) => f === file) + 1)
    .toString(16)
    .padStart(64, "0");

function manifest(families: string[]) {
  return {
    families: families.map((family) => ({
      family,
      faces: SERVED.filter(([f]) => f === family).map(([, style, file]) => ({
        id: idOf(file),
        style,
        bold: style === "Bold",
        italic: style === "Oblique",
        weight: style === "Bold" ? 700 : 400,
        postscriptName: file.replace(".ttf", ""),
        format: "ttf",
        size: bytesOf(file).byteLength,
      })),
    })),
  };
}

const ALL_FAMILIES = [...new Set(SERVED.map(([family]) => family))];

function serve(families = ALL_FAMILIES, failing = new Set<string>()): void {
  get.mockImplementation(async (url: string) => {
    if (url === SERVER_FONTS_URL) return { data: manifest(families) };
    const served = SERVED.find(([, , file]) => url.endsWith(idOf(file)));
    if (!served || failing.has(served[2])) throw new Error("unavailable");
    return { data: bytesOf(served[2]) };
  });
}

function downloads(file: string): number {
  return get.mock.calls.filter(([url]) => url.endsWith(idOf(file))).length;
}

const jarFetch = vi.fn(async (url: string) => {
  const file = url.slice(url.lastIndexOf("/") + 1);
  return SERVED.some(([, , f]) => f === file)
    ? new Response(bytesOf(file))
    : new Response(null, { status: 404 });
});

function labels(): string[] {
  return scanFaces().map((face) => face.label);
}

beforeEach(() => {
  get.mockReset();
  jarFetch.mockReset();
  vi.stubGlobal("fetch", jarFetch);
  clearFontFetchCache();
  forgetServerFontList();
  resetLocalFontsCache();
  _resetScanFacesForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete (window as unknown as { queryLocalFonts?: unknown }).queryLocalFonts;
});

describe("bundled scan faces", () => {
  it("builds the four bundled faces, each with its bold cut, from the server", async () => {
    serve();
    const before = scanFacesGeneration();
    await loadBundledScanFaces();

    const bundled = scanFaces().filter((face) => face.source === "bundled");
    expect(bundled.map((face) => face.label)).toEqual(
      BUNDLED_SCAN_FONTS.map((spec) => spec.label),
    );
    for (const face of bundled) {
      expect(face.bold).not.toBe(face.family);
      expect(face.metrics?.size).toBe(2);
    }
    expect(scanFacesGeneration()).toBeGreaterThan(before);
    expect(jarFetch).not.toHaveBeenCalled();
  });

  it("loads a face again after its download failed", async () => {
    serve(ALL_FAMILIES, new Set(["Caladea-Regular.ttf"]));
    await loadBundledScanFaces();
    expect(labels()).not.toContain("Cambria (Caladea)");

    serve();
    await loadBundledScanFaces();
    expect(labels()).toContain("Cambria (Caladea)");
  });

  it("retries an advertised bold cut after its download failed", async () => {
    serve(ALL_FAMILIES, new Set(["Carlito-Bold.ttf"]));
    await loadBundledScanFaces();
    expect(labels()).toContain("Calibri (Carlito)");
    expect(downloads("Carlito-Bold.ttf")).toBe(2);

    serve();
    await loadBundledScanFaces();
    expect(downloads("Carlito-Bold.ttf")).toBe(3);
    expect(
      scanFaces().find((face) => face.label === "Calibri (Carlito)")?.bold,
    ).toBe("Carlito Bold");
  });

  it("falls back to the static font files when the server manifest is unavailable", async () => {
    get.mockRejectedValue(new Error("not found"));
    await loadBundledScanFaces();

    expect(labels()).toEqual(
      expect.arrayContaining(BUNDLED_SCAN_FONTS.map((spec) => spec.label)),
    );
    expect(jarFetch.mock.calls.map(([url]) => url.split("/").pop())).toEqual(
      expect.arrayContaining(["Carlito-Regular.ttf", "Caladea-Bold.ttf"]),
    );
  });

  it("retries after a failed manifest and static files", async () => {
    get.mockRejectedValue(new Error("not found"));
    jarFetch.mockImplementation(
      async () => new Response(null, { status: 404 }),
    );
    await loadBundledScanFaces();

    expect(scanFaces().filter((face) => face.source === "bundled")).toEqual([]);

    serve();
    await loadBundledScanFaces();

    expect(labels()).toEqual(
      expect.arrayContaining(BUNDLED_SCAN_FONTS.map((spec) => spec.label)),
    );
  });

  it("only offers the bundled faces the server manifest contains", async () => {
    serve(["DejaVu Sans", "DejaVu Serif"]);
    await loadBundledScanFaces();

    expect(labels()).not.toContain("Calibri (Carlito)");
    expect(labels()).toContain("DejaVu Sans");
    expect(jarFetch).not.toHaveBeenCalled();
    expect(downloads("DejaVuSans.ttf")).toBe(1);
  });

  it("lets the page draw the server face, its bold cut under the regular family", async () => {
    const added: Array<[string, string]> = [];
    vi.stubGlobal(
      "FontFace",
      class {
        constructor(
          readonly family: string,
          _bytes: ArrayBuffer,
          readonly descriptors: { weight: string },
        ) {}
        load() {
          return Promise.resolve(this);
        }
      },
    );
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: {
        add: (f: { family: string; descriptors: { weight: string } }) =>
          added.push([f.family, f.descriptors.weight]),
      },
    });
    try {
      serve();
      await loadBundledScanFaces();
      await vi.waitFor(() =>
        expect(added).toEqual(
          expect.arrayContaining([
            [`serverface-${idOf("Carlito-Regular.ttf")}`, "1 1000"],
            [`serverface-${idOf("Carlito-Bold.ttf")}`, "1 1000"],
          ]),
        ),
      );
      expect(scanFaceCssFamily("Carlito Bold")).toContain(
        `"serverface-${idOf("Carlito-Bold.ttf")}"`,
      );
    } finally {
      Reflect.deleteProperty(document, "fonts");
    }
  });

  it("loads the font bytes again after the server font list was reset", async () => {
    serve();
    await loadBundledScanFaces();
    expect(getExternalFontBytes("Carlito")).not.toBeNull();

    forgetServerFontList();
    await loadBundledScanFaces();
    expect(getExternalFontBytes("Carlito")?.byteLength).toBe(
      bytesOf("Carlito-Regular.ttf").byteLength,
    );
  });
});

describe("bundled scan faces across a server reset", () => {
  it("clears static bundled faces when their CSS registrations are removed", async () => {
    const removed: string[] = [];
    const added: string[] = [];
    vi.stubGlobal(
      "FontFace",
      class {
        constructor(
          readonly family: string,
          _bytes: ArrayBuffer,
          _descriptors: { weight: string },
        ) {}
        load() {
          return Promise.resolve(this);
        }
      },
    );
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: {
        add: (face: { family: string }) => added.push(face.family),
        delete: (face: { family: string }) => removed.push(face.family),
      },
    });
    try {
      get.mockRejectedValue(new Error("not found"));
      await loadBundledScanFaces();
      await vi.waitFor(() => expect(added.length).toBeGreaterThan(0));
      expect(labels()).toContain("Calibri (Carlito)");

      forgetServerFontList();
      const before = scanFacesGeneration();
      await loadScriptScanFaces(scanScriptsOf("ー"));

      expect(labels()).not.toContain("Calibri (Carlito)");
      expect(removed.length).toBeGreaterThan(0);
      expect(scanFacesGeneration()).toBeGreaterThan(before);
    } finally {
      Reflect.deleteProperty(document, "fonts");
    }
  });

  it("keeps the faces of the load that started after the reset", async () => {
    jarFetch.mockImplementation(
      async () => new Response(null, { status: 404 }),
    );
    let answer: (value: { data: unknown }) => void = () => {};
    get.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    const first = loadBundledScanFaces();
    forgetServerFontList();
    serve();
    await loadBundledScanFaces();
    answer({ data: manifest(ALL_FAMILIES) });
    await first;
    expect(labels()).toEqual(
      expect.arrayContaining(BUNDLED_SCAN_FONTS.map((spec) => spec.label)),
    );
  });
});

describe("script scan faces", () => {
  it("loads the bundled Droid face for Japanese text when Noto JP is absent", async () => {
    serve(ALL_FAMILIES.filter((family) => family !== "Noto Sans JP"));
    await loadScriptScanFaces(scanScriptsOf("請求書 お支払い"));

    expect(labels()).toContain("Droid Sans Fallback Full");
  });

  it("loads the server's Japanese font once for Japanese text", async () => {
    serve();
    await loadScriptScanFaces(scanScriptsOf("請求書 お支払い ください"));
    await loadScriptScanFaces(scanScriptsOf("請求書 お支払い"));

    expect(labels().filter((label) => label === "Noto Sans JP")).toHaveLength(
      1,
    );
    expect(downloads("NotoSansJP-Regular.ttf")).toBe(1);
    expect(downloads("NotoSansSC-Regular.ttf")).toBe(0);
  });

  it("recognizes the bundled Droid face for Korean, Japanese and Chinese text", async () => {
    for (const text of ["한국어", "日本語", "中文"]) {
      _resetScanFacesForTests();
      forgetServerFontList();
      serve(["Droid Sans Fallback Full"]);
      await loadScriptScanFaces(scanScriptsOf(text));
      expect(labels()).toContain("Droid Sans Fallback Full");
    }
  });

  it("waits for the shared script download before resolving every requester", async () => {
    let release: (() => void) | undefined;
    const droid = idOf("DroidSansFallbackFull.ttf");
    get.mockImplementation(async (url: string) => {
      if (url === SERVER_FONTS_URL)
        return { data: manifest(["Droid Sans Fallback Full"]) };
      if (url.endsWith(droid)) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return { data: bytesOf("DroidSansFallbackFull.ttf") };
      }
      throw new Error("unavailable");
    });
    let koreanDone = false;
    let japaneseDone = false;
    const korean = loadScriptScanFaces(scanScriptsOf("한국어")).then(() => {
      koreanDone = true;
    });
    const japanese = loadScriptScanFaces(scanScriptsOf("請求書")).then(() => {
      japaneseDone = true;
    });

    await vi.waitFor(() => expect(release).toBeDefined());
    await Promise.resolve();
    expect(koreanDone).toBe(false);
    expect(japaneseDone).toBe(false);
    expect(downloads("DroidSansFallbackFull.ttf")).toBe(1);

    release!();
    await Promise.all([korean, japanese]);
    expect(labels()).toContain("Droid Sans Fallback Full");
  });

  it("loads one Chinese font for Chinese text", async () => {
    serve();
    await loadScriptScanFaces(scanScriptsOf("发票 请于六月三十日前付款"));

    expect(labels()).toContain("Noto Sans SC");
    expect(downloads("NotoSansJP-Regular.ttf")).toBe(0);
  });

  it("tries again after the font list failed to load", async () => {
    get.mockRejectedValue(new Error("restarting"));
    await loadScriptScanFaces(scanScriptsOf("請求書 お支払い"));
    expect(labels()).not.toContain("Noto Sans JP");

    serve();
    await loadScriptScanFaces(scanScriptsOf("請求書 お支払い"));
    expect(labels()).toContain("Noto Sans JP");
  });

  it("tries again after the font download failed", async () => {
    serve(ALL_FAMILIES, new Set(["NotoSansJP-Regular.ttf"]));
    await loadScriptScanFaces(scanScriptsOf("請求書 お支払い"));
    expect(labels()).not.toContain("Noto Sans JP");

    serve();
    await loadScriptScanFaces(scanScriptsOf("請求書 お支払い"));
    expect(labels()).toContain("Noto Sans JP");
  });

  it("loads the server's Japanese font again after the server font list was reset", async () => {
    serve();
    await loadScriptScanFaces(scanScriptsOf("請求書 お支払い"));

    forgetServerFontList();
    await loadScriptScanFaces(scanScriptsOf("請求書 お支払い"));
    expect(labels().filter((label) => label === "Noto Sans JP")).toHaveLength(
      1,
    );
    expect(getExternalFontBytes("Noto Sans JP")).not.toBeNull();
  });

  it("offers the Liberation clones for Cyrillic but not where base-14 can draw", async () => {
    serve();
    await loadScriptScanFaces(scanScriptsOf("Счёт для Ивана"));

    expect(labels()).toEqual(
      expect.arrayContaining([
        "Arial (Liberation Sans)",
        "Times New Roman (Liberation Serif)",
        "Courier New (Liberation Mono)",
      ]),
    );
    const cyrillic = candidateFaces("Счёт для Ивана").map((f) => f.label);
    expect(cyrillic).toContain("Arial (Liberation Sans)");
    expect(cyrillic).not.toContain("Helvetica / Arial");
    const latin = candidateFaces("Invoice for Jane").map((f) => f.label);
    expect(latin).toContain("Helvetica / Arial");
    expect(latin).not.toContain("Arial (Liberation Sans)");
  });
});

interface StubFace {
  family: string;
  style: string;
  file: string;
}

function stubDeviceFonts(faces: StubFace[]): void {
  (window as unknown as { queryLocalFonts: unknown }).queryLocalFonts =
    async () =>
      faces.map(({ family, style, file }) => ({
        family,
        style,
        fullName: `${family} ${style}`,
        postscriptName: `${family.replace(/ /g, "")}-${style}`,
        blob: async () => ({ arrayBuffer: async () => bytesOf(file) }),
      }));
}

describe("which scripts device fonts are tried for", () => {
  it("tries device fonts for Latin, Cyrillic and listed scripts", () => {
    expect(deviceFontsCouldCover("Invoice 4471 for Jane")).toBe(true);
    expect(deviceFontsCouldCover("Счёт для Ивана")).toBe(true);
    expect(deviceFontsCouldCover("청구서 4471")).toBe(true);
  });

  it("does not for a script no listed device font draws", () => {
    expect(deviceFontsCouldCover("ინვოისი 4471")).toBe(false);
  });
});

describe("device scan faces", () => {
  it("loads the bold cut of a family whose name contains a style word", async () => {
    stubDeviceFonts([
      {
        family: "Times New Roman",
        style: "Regular",
        file: "LiberationSerif-Regular.ttf",
      },
      { family: "Times New Roman", style: "Bold", file: "Carlito-Bold.ttf" },
    ]);
    expect(await loadDeviceScanFaces()).toBe(1);

    const times = scanFaces().find((face) => face.label === "Times New Roman");
    expect(times?.bold).toBe("Times New Roman Bold");
    expect(times?.metrics?.size).toBe(2);
  });

  it("asks again after the user declined", async () => {
    (window as unknown as { queryLocalFonts: unknown }).queryLocalFonts =
      async () => {
        throw new DOMException("denied", "NotAllowedError");
      };
    expect(await loadDeviceScanFaces()).toBe(0);

    stubDeviceFonts([
      { family: "Georgia", style: "Regular", file: "DejaVuSerif.ttf" },
    ]);
    expect(await loadDeviceScanFaces()).toBe(1);
  });

  it("reads a family again after reading its file failed", async () => {
    let failing = true;
    (window as unknown as { queryLocalFonts: unknown }).queryLocalFonts =
      async () => [
        {
          family: "Georgia",
          style: "Regular",
          fullName: "Georgia Regular",
          postscriptName: "Georgia-Regular",
          blob: async () => {
            if (failing) throw new Error("busy");
            return { arrayBuffer: async () => bytesOf("DejaVuSerif.ttf") };
          },
        },
      ];
    expect(await loadDeviceScanFaces()).toBe(0);

    failing = false;
    expect(await loadDeviceScanFaces()).toBe(1);
  });

  it("skips families the server or base-14 already provide", async () => {
    serve();
    await loadScriptScanFaces(scanScriptsOf("請求書 お支払い"));
    stubDeviceFonts([
      { family: "Noto Sans JP", style: "Regular", file: "Caladea-Regular.ttf" },
      { family: "Helvetica", style: "Regular", file: "Carlito-Regular.ttf" },
      { family: "Georgia", style: "Regular", file: "DejaVuSerif.ttf" },
    ]);
    expect(await loadDeviceScanFaces()).toBe(1);

    expect(labels().filter((label) => label === "Noto Sans JP")).toHaveLength(
      1,
    );
    expect(scanFaces().filter((face) => face.family === "Helvetica")).toEqual([
      expect.objectContaining({ source: "base14" }),
    ]);
  });

  it("reads a script's installed fonts once that script turns up after Latin", async () => {
    serve([]);
    stubDeviceFonts([
      { family: "Georgia", style: "Regular", file: "DejaVuSerif.ttf" },
      { family: "Yu Gothic", style: "Regular", file: "NotoSansJP-Regular.ttf" },
    ]);
    expect(await loadDeviceScanFaces()).toBe(1);

    await loadScriptScanFaces(scanScriptsOf("請求書 お支払い"));
    expect(await loadDeviceScanFaces()).toBe(2);
    expect(labels()).toEqual(expect.arrayContaining(["Georgia", "Yu Gothic"]));
  });

  it("keeps one face when two families share the same outlines", async () => {
    serve([]);
    await loadScriptScanFaces(scanScriptsOf("发票"));
    stubDeviceFonts([
      { family: "Heiti SC", style: "Regular", file: "DejaVuSans.ttf" },
      { family: "Heiti TC", style: "Regular", file: "DejaVuSans.ttf" },
    ]);
    expect(await loadDeviceScanFaces()).toBe(1);
  });
});

describe("script detection", () => {
  it("recognises astral Han and Bopomofo", () => {
    expect(scanScriptsOf("𠮷")).toContain("han");
    expect(scanScriptsOf("ㄅㄆㄇ")).toContain("bopomofo");
  });

  it("recognises the Japanese shared marks as kana", () => {
    expect(scanScriptsOf("ー")).toContain("kana");
    expect(scanScriptsOf("・")).toContain("kana");
    expect(scanScriptsOf("゠")).toContain("kana");
  });
});
