// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { usePortfolioSession } from "@editor/components/viewer/hooks/usePortfolioSession";

const readPortfolioMembers = vi.hoisted(() => vi.fn());
const flattenAcrobatSignPortfolio = vi.hoisted(() => vi.fn());

vi.mock("@editor/utils/portfolioMembers", () => ({
  readPortfolioMembers,
  flattenAcrobatSignPortfolio,
}));

const member = { index: 0, name: "note.txt" };

describe("usePortfolioSession", () => {
  beforeEach(() => {
    readPortfolioMembers.mockReset();
    readPortfolioMembers.mockResolvedValue([member]);
    flattenAcrobatSignPortfolio.mockReset();
    flattenAcrobatSignPortfolio.mockResolvedValue(null);
  });

  it("reads members from a PDF", async () => {
    const file = new File(["%PDF-1.7"], "portfolio.pdf", {
      type: "application/pdf",
    });

    const { result } = renderHook(() => usePortfolioSession(file));

    await waitFor(() => expect(result.current.session?.file).toBe(file));
    expect(readPortfolioMembers).toHaveBeenCalledWith(file);
  });

  it("never parses a file that is not a PDF", async () => {
    const file = new File(["not a pdf"], "member.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });

    const { result } = renderHook(() => usePortfolioSession(file));

    await waitFor(() => expect(result.current.session).toBeNull());
    expect(readPortfolioMembers).not.toHaveBeenCalled();
  });

  it("keeps the portfolio pinned while a non-PDF member is on screen", async () => {
    const portfolio = new File(["%PDF-1.7"], "portfolio.pdf", {
      type: "application/pdf",
    });
    const { result, rerender } = renderHook(
      ({ file }: { file: File }) => usePortfolioSession(file),
      { initialProps: { file: portfolio } },
    );
    await waitFor(() => expect(result.current.session?.file).toBe(portfolio));

    rerender({ file: new File(["x"], "note.txt", { type: "text/plain" }) });

    await waitFor(() =>
      expect(result.current.activeMemberName).toBe("note.txt"),
    );
    expect(result.current.session?.file).toBe(portfolio);
  });

  it("locks editing while a PDF portfolio is being checked", async () => {
    const portfolio = new File(["%PDF-1.7"], "portfolio.pdf", {
      type: "application/pdf",
    });
    let finish!: (members: (typeof member)[]) => void;
    readPortfolioMembers.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );

    const { result } = renderHook(() => usePortfolioSession(portfolio));

    expect(result.current.preparing).toBe(true);
    finish([member]);
    await waitFor(() => expect(result.current.session?.file).toBe(portfolio));
    expect(result.current.preparing).toBe(false);
  });

  it("renders an Acrobat Sign portfolio as a merged preview and keeps the member list reachable", async () => {
    const portfolio = new File(["%PDF-1.7"], "portfolio.pdf", {
      type: "application/pdf",
    });
    const flattened = new File(["%PDF-1.7 merged"], "portfolio.pdf", {
      type: "application/pdf",
    });
    flattenAcrobatSignPortfolio.mockResolvedValue({
      file: flattened,
      complete: true,
      permissions: 0,
      encrypted: false,
    });

    const { result } = renderHook(() => usePortfolioSession(portfolio));

    await waitFor(() => expect(result.current.renderedFile).toBe(flattened));
    expect(result.current.session?.members).toEqual([member]);
    expect(result.current.autoOpen).toBe(false);
  });

  it("auto-opens the portfolio panel when the preview omits a member", async () => {
    const portfolio = new File(["%PDF-1.7"], "portfolio.pdf", {
      type: "application/pdf",
    });
    const flattened = new File(["%PDF-1.7 merged"], "portfolio.pdf", {
      type: "application/pdf",
    });
    flattenAcrobatSignPortfolio.mockResolvedValue({
      file: flattened,
      complete: false,
      permissions: 0,
      encrypted: false,
    });

    const { result } = renderHook(() => usePortfolioSession(portfolio));

    await waitFor(() => expect(result.current.renderedFile).toBe(flattened));
    expect(result.current.session?.members).toEqual([member]);
    expect(result.current.autoOpen).toBe(true);
  });

  it("clears preparing when reading members rejects", async () => {
    const portfolio = new File(["%PDF-1.7"], "portfolio.pdf", {
      type: "application/pdf",
    });
    readPortfolioMembers.mockRejectedValue(new Error("malformed portfolio"));

    const { result } = renderHook(() => usePortfolioSession(portfolio));

    await waitFor(() => expect(result.current.preparing).toBe(false));
    expect(result.current.session).toBeNull();
  });
});
