import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));

async function load() {
  vi.resetModules();
  return import("@editor/services/signInRequiredEndpoints");
}

describe("requiresSignIn", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it("gates conversion endpoints without a licence", async () => {
    invoke.mockResolvedValue({ valid: false });
    const { requiresSignIn } = await load();
    expect(await requiresSignIn("pdf-to-word")).toBe(true);
    expect(await requiresSignIn("file-to-pdf")).toBe(true);
    expect(await requiresSignIn("ocr-pdf")).toBe(true);
    expect(await requiresSignIn("merge-pdfs")).toBe(false);
  });

  it("unlocks conversion endpoints with a valid offline licence", async () => {
    invoke.mockResolvedValue({ valid: true });
    const { requiresSignIn } = await load();
    expect(await requiresSignIn("pdf-to-word")).toBe(false);
    expect(await requiresSignIn("file-to-pdf")).toBe(false);
    expect(await requiresSignIn("ocr-pdf")).toBe(false);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("stays gated when the licence check fails", async () => {
    invoke.mockImplementation(async () => {
      throw new Error("store unavailable");
    });
    const { requiresSignIn } = await load();
    expect(await requiresSignIn("pdf-to-word")).toBe(true);
  });

  it.each(["pdf-to-xlsx", "pdf-to-csv"])(
    "%s stays free: it ran offline without an account before Office Convert",
    async (endpoint) => {
      invoke.mockResolvedValue({ valid: false });
      const { requiresSignIn } = await load();
      expect(await requiresSignIn(endpoint)).toBe(false);
    },
  );
});
