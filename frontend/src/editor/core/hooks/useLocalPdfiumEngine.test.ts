// @vitest-environment jsdom
import { describe, expect, test, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const mockCreatePdfiumEngine = vi.fn();

vi.mock("@embedpdf/engines/pdfium-worker-engine", () => ({
  createPdfiumEngine: (...args: unknown[]) => mockCreatePdfiumEngine(...args),
}));

const mockStartEagerWasmCompilation = vi.fn();
const mockWasm = vi.hoisted(() => ({
  modulePromise: Promise.resolve<WebAssembly.Module | null>(null),
}));

vi.mock("@editor/services/wasmPrecompiler", () => ({
  startEagerWasmCompilation: () => mockStartEagerWasmCompilation(),
  get pdfiumWasmModulePromise() {
    return mockWasm.modulePromise;
  },
}));

const WASM_URL = "https://example.com/pdfium.wasm";

function engineWith(wait: (ok: () => void, fail: () => void) => void) {
  return {
    closeAllDocuments: () => ({ wait }),
    destroy: vi.fn(),
  };
}

describe("useLocalPdfiumEngine", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWasm.modulePromise = Promise.resolve(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("hands the precompiled module to the worker engine", async () => {
    const engine = engineWith((ok) => ok());
    mockCreatePdfiumEngine.mockReturnValue(engine);
    const compiled = {} as WebAssembly.Module;
    mockWasm.modulePromise = Promise.resolve(compiled);

    try {
      const { useLocalPdfiumEngine } =
        await import("@editor/hooks/useLocalPdfiumEngine");

      const { result } = renderHook(() =>
        useLocalPdfiumEngine({ wasmUrl: WASM_URL }),
      );

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(mockStartEagerWasmCompilation).toHaveBeenCalledTimes(1);
      expect(mockCreatePdfiumEngine).toHaveBeenCalledWith(
        WASM_URL,
        expect.objectContaining({ wasmModule: compiled }),
      );
      expect(result.current.engine).toBe(engine);
    } finally {
      mockWasm.modulePromise = Promise.resolve(null);
    }
  });

  test("destroys the engine when its documents close successfully", async () => {
    const engine = engineWith((ok) => ok());
    mockCreatePdfiumEngine.mockReturnValue(engine);

    const { useLocalPdfiumEngine } =
      await import("@editor/hooks/useLocalPdfiumEngine");

    const { unmount } = renderHook(() =>
      useLocalPdfiumEngine({ wasmUrl: WASM_URL }),
    );
    await waitFor(() => {
      expect(mockCreatePdfiumEngine).toHaveBeenCalledTimes(1);
    });

    unmount();

    expect(engine.destroy).toHaveBeenCalledTimes(1);
  });

  test("still destroys the engine when closing its documents fails", async () => {
    // The engine's `wait` runs only one of its two callbacks, so destroy has to
    // be registered on the failure path too or the worker leaks.
    const engine = engineWith((_ok, fail) => fail());
    mockCreatePdfiumEngine.mockReturnValue(engine);

    const { useLocalPdfiumEngine } =
      await import("@editor/hooks/useLocalPdfiumEngine");

    const { unmount } = renderHook(() =>
      useLocalPdfiumEngine({ wasmUrl: WASM_URL }),
    );
    await waitFor(() => {
      expect(mockCreatePdfiumEngine).toHaveBeenCalledTimes(1);
    });

    unmount();

    expect(engine.destroy).toHaveBeenCalledTimes(1);
  });

  test("destroys the engine when closeAllDocuments is absent or returns nothing", async () => {
    const absent = { destroy: vi.fn() };
    const noTask = { closeAllDocuments: () => undefined, destroy: vi.fn() };
    mockCreatePdfiumEngine
      .mockReturnValueOnce(absent)
      .mockReturnValueOnce(noTask);

    const { useLocalPdfiumEngine } =
      await import("@editor/hooks/useLocalPdfiumEngine");

    const first = renderHook(() => useLocalPdfiumEngine({ wasmUrl: WASM_URL }));
    await waitFor(() => {
      expect(mockCreatePdfiumEngine).toHaveBeenCalledTimes(1);
    });
    first.unmount();
    expect(absent.destroy).toHaveBeenCalledTimes(1);

    const second = renderHook(() =>
      useLocalPdfiumEngine({ wasmUrl: WASM_URL }),
    );
    await waitFor(() => {
      expect(mockCreatePdfiumEngine).toHaveBeenCalledTimes(2);
    });
    second.unmount();
    expect(noTask.destroy).toHaveBeenCalledTimes(1);
  });

  test("destroys the engine when closing its documents throws", async () => {
    const engine = {
      closeAllDocuments: () => {
        throw new Error("close failed");
      },
      destroy: vi.fn(),
    };
    mockCreatePdfiumEngine.mockReturnValue(engine);

    const { useLocalPdfiumEngine } =
      await import("@editor/hooks/useLocalPdfiumEngine");

    const { unmount } = renderHook(() =>
      useLocalPdfiumEngine({ wasmUrl: WASM_URL }),
    );
    await waitFor(() => {
      expect(mockCreatePdfiumEngine).toHaveBeenCalledTimes(1);
    });

    unmount();

    expect(engine.destroy).toHaveBeenCalledTimes(1);
  });

  test("destroys the engine exactly once when both close callbacks run", async () => {
    const engine = {
      closeAllDocuments: () => ({
        wait: (ok: () => void) => {
          ok();
          ok();
        },
      }),
      destroy: vi.fn(),
    };
    mockCreatePdfiumEngine.mockReturnValue(engine);

    const { useLocalPdfiumEngine } =
      await import("@editor/hooks/useLocalPdfiumEngine");

    const { unmount } = renderHook(() =>
      useLocalPdfiumEngine({ wasmUrl: WASM_URL }),
    );
    await waitFor(() => {
      expect(mockCreatePdfiumEngine).toHaveBeenCalledTimes(1);
    });

    unmount();

    expect(engine.destroy).toHaveBeenCalledTimes(1);
  });

  test("destroys the previous engine when the wasm url changes", async () => {
    const first = engineWith((ok) => ok());
    const second = engineWith((ok) => ok());
    mockCreatePdfiumEngine
      .mockReturnValueOnce(first)
      .mockReturnValueOnce(second);

    const { useLocalPdfiumEngine } =
      await import("@editor/hooks/useLocalPdfiumEngine");

    const { result, rerender } = renderHook(
      ({ url }: { url: string }) => useLocalPdfiumEngine({ wasmUrl: url }),
      { initialProps: { url: WASM_URL } },
    );
    await waitFor(() => {
      expect(result.current.engine).toBe(first);
    });

    rerender({ url: "https://example.com/other.wasm" });

    await waitFor(() => {
      expect(result.current.engine).toBe(second);
    });
    expect(first.destroy).toHaveBeenCalledTimes(1);
  });

  test("clears a prior error once a later attempt succeeds", async () => {
    mockCreatePdfiumEngine.mockImplementationOnce(() => {
      throw new Error("engine failed");
    });
    const recovered = engineWith((ok) => ok());
    mockCreatePdfiumEngine.mockReturnValueOnce(recovered);

    const { useLocalPdfiumEngine } =
      await import("@editor/hooks/useLocalPdfiumEngine");

    const { result, rerender } = renderHook(
      ({ url }: { url: string }) => useLocalPdfiumEngine({ wasmUrl: url }),
      { initialProps: { url: WASM_URL } },
    );
    await waitFor(() => {
      expect(result.current.error).not.toBeNull();
    });

    rerender({ url: "https://example.com/other.wasm" });

    await waitFor(() => {
      expect(result.current.engine).toBe(recovered);
    });
    expect(result.current.error).toBeNull();
  });
});
