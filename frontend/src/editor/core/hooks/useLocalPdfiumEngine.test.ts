// @vitest-environment jsdom
import { describe, expect, test, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const mockCreatePdfiumEngine = vi.fn();

vi.mock("@embedpdf/engines/pdfium-worker-engine", () => ({
  createPdfiumEngine: (...args: unknown[]) => mockCreatePdfiumEngine(...args),
}));

const mockStartEagerWasmCompilation = vi.fn();

vi.mock("@editor/services/wasmPrecompiler", () => ({
  startEagerWasmCompilation: () => mockStartEagerWasmCompilation(),
}));

const fontBaseMocks = vi.hoisted(() => ({
  baseUrl: "http://127.0.0.1:41001/fonts",
  listeners: new Set<(url: string) => void>(),
}));

vi.mock("@editor/services/fontBaseUrl", () => ({
  getFontBaseUrl: () => fontBaseMocks.baseUrl,
  subscribeToFontBaseUrl: (listener: (url: string) => void) => {
    fontBaseMocks.listeners.add(listener);
    return () => {
      fontBaseMocks.listeners.delete(listener);
    };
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
    fontBaseMocks.baseUrl = "http://127.0.0.1:41001/fonts";
    fontBaseMocks.listeners.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("creates the worker engine from the wasm url without gating on the precompiled module", async () => {
    const engine = engineWith((ok) => ok());
    mockCreatePdfiumEngine.mockReturnValue(engine);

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
      expect.not.objectContaining({ wasmModule: expect.anything() }),
    );
    expect(result.current.engine).toBe(engine);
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

  test("posts updated font base URLs to the live worker without recreating the engine", async () => {
    const postMessage = vi.fn();
    const engine = {
      ...engineWith((ok) => ok()),
      executor: { worker: { postMessage } },
    };
    mockCreatePdfiumEngine.mockReturnValue(engine);

    const { useLocalPdfiumEngine } =
      await import("@editor/hooks/useLocalPdfiumEngine");

    const fontFallback = {
      baseUrl: "http://127.0.0.1:41001/fonts",
      fonts: {},
    };
    const { result } = renderHook(() =>
      useLocalPdfiumEngine({
        wasmUrl: WASM_URL,
        fontFallback,
      }),
    );
    await waitFor(() => {
      expect(result.current.engine).toBe(engine);
    });

    fontBaseMocks.baseUrl = "http://127.0.0.1:42002/fonts";
    for (const listener of fontBaseMocks.listeners) {
      listener("http://127.0.0.1:42002/fonts");
    }

    expect(postMessage).toHaveBeenCalledWith({
      type: "stirlingSetFontBaseUrl",
      baseUrl: "http://127.0.0.1:42002/fonts",
    });
    expect(mockCreatePdfiumEngine).toHaveBeenCalledTimes(1);
    expect(engine.destroy).not.toHaveBeenCalled();
  });

  test("waits to create the engine while fontFallback is null", async () => {
    const engine = engineWith((ok) => ok());
    mockCreatePdfiumEngine.mockReturnValue(engine);

    const { useLocalPdfiumEngine } =
      await import("@editor/hooks/useLocalPdfiumEngine");

    const { result, rerender } = renderHook(
      ({
        fontFallback,
      }: {
        fontFallback: null | { fonts: Record<string, never> };
      }) => useLocalPdfiumEngine({ wasmUrl: WASM_URL, fontFallback }),
      {
        initialProps: {
          fontFallback: null as null | { fonts: Record<string, never> },
        },
      },
    );

    expect(mockCreatePdfiumEngine).not.toHaveBeenCalled();
    expect(result.current.engine).toBeNull();
    expect(result.current.isLoading).toBe(true);

    rerender({ fontFallback: { fonts: {} } });
    await waitFor(() => {
      expect(result.current.engine).toBe(engine);
    });
    expect(mockCreatePdfiumEngine).toHaveBeenCalledTimes(1);
  });
});
