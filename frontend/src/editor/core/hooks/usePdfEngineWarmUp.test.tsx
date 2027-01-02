// @vitest-environment jsdom
import React from "react";
import { describe, expect, test, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import {
  FileStoreContext,
  type FileStateStore,
} from "@editor/contexts/file/contexts";
import type { FileContextState } from "@editor/types/fileContext";
import type { FileId } from "@editor/types/file";

const mockStartEagerWasmCompilation = vi.fn();

vi.mock("@editor/services/wasmPrecompiler", () => ({
  startEagerWasmCompilation: () => mockStartEagerWasmCompilation(),
}));

interface MutableMockStore extends FileStateStore {
  setFiles: (ids: FileId[]) => void;
}

function createMockStore(initialFileIds: FileId[] = []): MutableMockStore {
  let state = {
    files: {
      ids: initialFileIds,
      byId: {},
    },
  } as unknown as FileContextState;
  const listeners = new Set<() => void>();

  return {
    getState: () => state,
    setFiles: (ids: FileId[]) => {
      state = {
        ...state,
        files: { ...state.files, ids },
      };
      listeners.forEach((l) => l());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    selectors: {} as FileStateStore["selectors"],
  };
}

describe("usePdfEngineWarmUp", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test("warms up immediately when files already exist in store", async () => {
    const store = createMockStore(["file-1" as FileId]);
    const { usePdfEngineWarmUp } =
      await import("@editor/hooks/usePdfEngineWarmUp");

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <FileStoreContext.Provider value={store}>
        {children}
      </FileStoreContext.Provider>
    );

    renderHook(() => usePdfEngineWarmUp(), { wrapper });

    expect(mockStartEagerWasmCompilation).toHaveBeenCalledTimes(1);
  });

  test("preloads once the browser is idle after boot", async () => {
    const store = createMockStore([]);
    const { usePdfEngineWarmUp } =
      await import("@editor/hooks/usePdfEngineWarmUp");

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <FileStoreContext.Provider value={store}>
        {children}
      </FileStoreContext.Provider>
    );

    renderHook(() => usePdfEngineWarmUp(), { wrapper });

    expect(mockStartEagerWasmCompilation).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });

    expect(mockStartEagerWasmCompilation).toHaveBeenCalledTimes(1);
  });

  test("does not warm up for pointer input outside the file picker", async () => {
    const store = createMockStore([]);
    const { usePdfEngineWarmUp } =
      await import("@editor/hooks/usePdfEngineWarmUp");

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <FileStoreContext.Provider value={store}>
        {children}
      </FileStoreContext.Provider>
    );

    renderHook(() => usePdfEngineWarmUp(), { wrapper });

    act(() => {
      window.dispatchEvent(new Event("pointerdown"));
      window.dispatchEvent(new Event("click"));
    });

    expect(mockStartEagerWasmCompilation).not.toHaveBeenCalled();
  });

  test("warms up when the file picker is opened", async () => {
    const store = createMockStore([]);
    const { usePdfEngineWarmUp } =
      await import("@editor/hooks/usePdfEngineWarmUp");

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <FileStoreContext.Provider value={store}>
        {children}
      </FileStoreContext.Provider>
    );

    renderHook(() => usePdfEngineWarmUp(), { wrapper });

    const input = document.createElement("input");
    input.type = "file";
    input.style.display = "none";
    document.body.appendChild(input);

    act(() => {
      input.dispatchEvent(new Event("click", { bubbles: true }));
    });

    expect(mockStartEagerWasmCompilation).toHaveBeenCalledTimes(1);

    // A second open must not warm the engine again.
    act(() => {
      input.dispatchEvent(new Event("click", { bubbles: true }));
    });
    expect(mockStartEagerWasmCompilation).toHaveBeenCalledTimes(1);

    input.remove();
  });

  test("triggers early when file is added to store", async () => {
    const store = createMockStore([]);
    const { usePdfEngineWarmUp } =
      await import("@editor/hooks/usePdfEngineWarmUp");

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <FileStoreContext.Provider value={store}>
        {children}
      </FileStoreContext.Provider>
    );

    renderHook(() => usePdfEngineWarmUp(), { wrapper });

    expect(mockStartEagerWasmCompilation).not.toHaveBeenCalled();

    act(() => {
      store.setFiles(["new-file" as FileId]);
    });

    expect(mockStartEagerWasmCompilation).toHaveBeenCalledTimes(1);
  });

  test("warms up only for an OS file drag, not an internal drag", async () => {
    const store = createMockStore([]);
    const { usePdfEngineWarmUp } =
      await import("@editor/hooks/usePdfEngineWarmUp");

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <FileStoreContext.Provider value={store}>
        {children}
      </FileStoreContext.Provider>
    );

    renderHook(() => usePdfEngineWarmUp(), { wrapper });

    act(() => {
      window.dispatchEvent(new Event("dragenter"));
    });
    expect(mockStartEagerWasmCompilation).not.toHaveBeenCalled();

    act(() => {
      const fileDrag = new Event("dragenter") as Event & {
        dataTransfer?: { types: string[] };
      };
      fileDrag.dataTransfer = { types: ["Files"] };
      window.dispatchEvent(fileDrag);
    });
    expect(mockStartEagerWasmCompilation).toHaveBeenCalledTimes(1);
  });

  test("warms up when the file picker takes focus", async () => {
    const store = createMockStore([]);
    const { usePdfEngineWarmUp } =
      await import("@editor/hooks/usePdfEngineWarmUp");

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <FileStoreContext.Provider value={store}>
        {children}
      </FileStoreContext.Provider>
    );

    renderHook(() => usePdfEngineWarmUp(), { wrapper });

    const input = document.createElement("input");
    input.type = "file";
    document.body.appendChild(input);

    act(() => {
      input.dispatchEvent(new Event("focusin", { bubbles: true }));
    });

    expect(mockStartEagerWasmCompilation).toHaveBeenCalledTimes(1);

    input.remove();
  });
});
