import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import apiClient from "@editor/services/apiClient";
import {
  fetchAccessedShareLinks,
  fetchServerFiles,
  serverFilesChanged,
} from "@editor/services/serverFileList";

vi.mock("@editor/services/apiClient", () => ({ default: { get: vi.fn() } }));
const get = vi.mocked(apiClient.get);

describe("server file list", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    serverFilesChanged();
    get.mockReset();
    get.mockImplementation(() => new Promise(() => {}));
  });
  afterEach(() => vi.useRealTimers());

  it("shares one request between readers that start together", async () => {
    get.mockResolvedValue({ data: [{ id: 1 }] });
    const lists = await Promise.all([fetchServerFiles(), fetchServerFiles()]);
    expect(lists).toEqual([[{ id: 1 }], [{ id: 1 }]]);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("asks again once the first answer is in", async () => {
    get.mockResolvedValue({ data: [] });
    await fetchServerFiles();
    await fetchServerFiles();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("does not join a read that began before a change", () => {
    void fetchServerFiles();
    serverFilesChanged();
    void fetchServerFiles();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("does not join a read that began a while ago", () => {
    void fetchServerFiles();
    vi.advanceTimersByTime(300);
    void fetchServerFiles();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("keeps files and share links apart, and retries after a failure", async () => {
    get.mockRejectedValueOnce(new Error("offline"));
    get.mockResolvedValue({ data: null });
    await expect(fetchServerFiles()).rejects.toThrow("offline");
    await expect(fetchServerFiles()).resolves.toEqual([]);
    await expect(fetchAccessedShareLinks()).resolves.toEqual([]);
    expect(get.mock.calls.map(([url]) => url)).toEqual([
      "/api/v1/storage/files",
      "/api/v1/storage/files",
      "/api/v1/storage/share-links/accessed",
    ]);
  });
});
