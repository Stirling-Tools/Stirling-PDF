import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A worker that cannot start in this page (blocked by a content security
// policy, say) must hand rendering back to the main thread for good; one that
// crashes after starting is replaced on the next request instead.

type Behaviour =
  | "throw"
  | "fail-init"
  | "crash-on-render"
  | "stall-render"
  | "ok";

const behaviours = vi.hoisted(() => [] as Behaviour[]);
const created = vi.hoisted(() => ({ count: 0 }));
const workers = vi.hoisted(
  () => [] as { onerror: ((e: { message: string }) => void) | null }[],
);
const wasm = vi.hoisted(() => ({ promise: Promise.resolve(null) }));
const posted = vi.hoisted(() => [] as Record<string, unknown>[]);
const fontBase = vi.hoisted(() => ({ url: "http://127.0.0.1:54321/fonts" }));

vi.mock("@editor/services/pdfiumFontFallback", () => {
  const config = () => ({
    baseUrl: fontBase.url,
    defaultFont: "NotoSans-Regular.ttf",
    fonts: {},
    fontFamilies: {},
  });
  return {
    getLocalFontFallbackConfig: config,
    resolveLocalFontFallbackConfig: async () => config(),
  };
});

vi.mock("@editor/workers/pdfRenderWorker?worker", () => ({
  default: class {
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onerror: ((e: { message: string }) => void) | null = null;
    private readonly behaviour: Behaviour;
    constructor() {
      this.behaviour = behaviours.shift() ?? "ok";
      if (this.behaviour === "throw") throw new Error("blocked by CSP");
      created.count++;
      workers.push(this);
    }
    postMessage(message: { id: number; type: string }) {
      posted.push(message);
      if (this.behaviour === "stall-render" && message.type !== "init") return;
      queueMicrotask(() => {
        if (
          (this.behaviour === "fail-init" && message.type === "init") ||
          (this.behaviour === "crash-on-render" && message.type !== "init")
        ) {
          this.onerror?.({ message: "worker died" });
          return;
        }
        this.onmessage?.({
          data: {
            id: message.id,
            ok: true,
            result:
              message.type === "init"
                ? undefined
                : {
                    pageCount: 1,
                    thumbnails: { rotated: "data:x" },
                    pageRotations: [0],
                    pageDimensions: [{ width: 1, height: 1 }],
                  },
          },
        });
      });
    }
    terminate() {}
  },
}));

vi.mock("@editor/services/wasmPrecompiler", () => ({
  get pdfiumWasmModulePromise() {
    return wasm.promise;
  },
  pdfiumWasmUrl: "pdfium.wasm",
  startEagerWasmCompilation: () => {},
}));

vi.mock("@editor/services/pdfiumService", () => ({
  PdfiumOpenError: class extends Error {
    constructor(readonly code: number) {
      super(`open failed ${code}`);
    }
  },
}));

async function loadClient() {
  vi.resetModules();
  return import("@editor/services/pdfRenderWorkerClient");
}

const render = (client: Awaited<ReturnType<typeof loadClient>>) =>
  client.renderFirstPageInWorker(
    new Blob(["%PDF"]),
    "",
    1,
    {},
    ["rotated"],
    false,
  );

beforeEach(() => {
  behaviours.length = 0;
  created.count = 0;
  workers.length = 0;
  posted.length = 0;
  fontBase.url = "http://127.0.0.1:54321/fonts";
  wasm.promise = Promise.resolve(null);
  vi.stubGlobal("Worker", class {});
  vi.stubGlobal("OffscreenCanvas", class {});
});
afterEach(() => vi.unstubAllGlobals());

describe("pdf render worker client", () => {
  it("renders in the worker when it starts", async () => {
    const client = await loadClient();
    await expect(render(client)).resolves.toMatchObject({ pageCount: 1 });
    expect(client.canRenderInWorker()).toBe(true);
  });

  it("hands the worker the fallback fonts, or non-embedded text renders blank", async () => {
    const client = await loadClient();
    await render(client);
    const init = posted.find((message) => message.type === "init");
    expect(init?.fontFallback).toMatchObject({
      defaultFont: expect.any(String),
      baseUrl: expect.stringMatching(/\/fonts$/),
    });
  });

  it("restarts the worker when the font base changes after startup", async () => {
    const client = await loadClient();
    await render(client);
    expect(created.count).toBe(1);

    fontBase.url = "https://pdf.example.test/fonts";
    await render(client);
    expect(created.count).toBe(2);
    const inits = posted.filter((message) => message.type === "init");
    expect(inits.at(-1)?.fontFallback).toMatchObject({
      baseUrl: "https://pdf.example.test/fonts",
    });
  });

  it("rejects a pending render as recoverable when the font base changes", async () => {
    behaviours.push("stall-render", "ok");
    const client = await loadClient();
    const pending = render(client);
    await vi.waitFor(() =>
      expect(posted.some((message) => message.type === "firstPage")).toBe(true),
    );

    fontBase.url = "https://pdf.example.test/fonts";
    const replacement = render(client);
    await expect(pending).rejects.toBeInstanceOf(
      client.RenderWorkerUnavailable,
    );
    await expect(replacement).resolves.toMatchObject({ pageCount: 1 });
    expect(created.count).toBe(2);
  });

  it("gives up on the worker when it cannot be constructed", async () => {
    behaviours.push("throw");
    const client = await loadClient();
    await expect(render(client)).rejects.toBeInstanceOf(
      client.RenderWorkerUnavailable,
    );
    expect(client.canRenderInWorker()).toBe(false);
  });

  it("gives up on the worker when it fails while starting", async () => {
    behaviours.push("fail-init");
    const client = await loadClient();
    await expect(render(client)).rejects.toBeInstanceOf(
      client.RenderWorkerUnavailable,
    );
    expect(client.canRenderInWorker()).toBe(false);
  });

  it("replaces a worker that crashes after starting", async () => {
    behaviours.push("crash-on-render", "ok");
    const client = await loadClient();
    const failed = await render(client).catch((e: unknown) => e);
    expect(failed).not.toBeInstanceOf(client.RenderWorkerUnavailable);
    expect(client.canRenderInWorker()).toBe(true);
    await expect(render(client)).resolves.toMatchObject({ pageCount: 1 });
    expect(created.count).toBe(2);
  });

  it("gives up on a worker that fails before the WASM module is compiled", async () => {
    let compiled!: (module: null) => void;
    wasm.promise = new Promise((resolve) => (compiled = resolve));
    const client = await loadClient();
    const rendered = render(client);
    workers[0].onerror?.({ message: "worker died" });
    compiled(null);
    await expect(rendered).rejects.toBeInstanceOf(
      client.RenderWorkerUnavailable,
    );
    expect(client.canRenderInWorker()).toBe(false);
  });
});
