// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useIndexedDBThumbnail } from "@editor/hooks/useIndexedDBThumbnail";
import type { StirlingFileStub } from "@editor/types/fileContext";

const state = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock("@editor/utils/thumbnailUtils", () => ({
  generateThumbnailForFile: state.generate,
}));
vi.mock("@editor/contexts/IndexedDBContext", () => ({
  useIndexedDB: () => ({ updateThumbnail: vi.fn() }),
}));
vi.mock("@editor/contexts/FileContext", () => ({
  useFileManagement: () => ({ updateStirlingFileStub: vi.fn() }),
  useFileSelectors: () => ({
    getFile: () => new File([""], "scan.tif", { type: "image/tiff" }),
  }),
}));

function stub(overrides: Partial<StirlingFileStub> = {}): StirlingFileStub {
  return {
    id: "file-1",
    name: "scan.tif",
    size: 10,
    type: "image/tiff",
    ...overrides,
  } as StirlingFileStub;
}

beforeEach(() => state.generate.mockReset());

it("reports generating from the first render until a no-thumbnail result settles", async () => {
  state.generate.mockResolvedValue("");
  const seen: boolean[] = [];
  const file = stub();
  const { result } = renderHook(() => {
    const value = useIndexedDBThumbnail(file);
    seen.push(value.isGenerating);
    return value;
  });
  expect(seen[0]).toBe(true);
  await waitFor(() => expect(result.current.isGenerating).toBe(false));
  expect(result.current.thumbnail).toBe("");
});

it("is not generating when the stub already carries a thumbnail", () => {
  const { result } = renderHook(() =>
    useIndexedDBThumbnail(stub({ thumbnailUrl: "data:image/jpeg;base64,x" })),
  );
  expect(result.current.isGenerating).toBe(false);
  expect(state.generate).not.toHaveBeenCalled();
});
