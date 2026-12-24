// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  findCsvMatchColumn,
  highlightMatches,
} from "@editor/components/viewer/nonpdf/viewerSearch";

describe("viewerSearch", () => {
  it("maps normalized highlight offsets back to the original characters", () => {
    const { container } = render(<div>{highlightMatches("İab", "a")}</div>);
    expect(container.querySelector("mark")?.textContent).toBe("a");

    const { container: second } = render(
      <div>{highlightMatches("İx", "x")}</div>,
    );
    expect(second.querySelector("mark")?.textContent).toBe("x");
  });

  it("uses whole-string casing for matches and merges overlapping ranges", () => {
    const { container: greek } = render(
      <div>{highlightMatches("ΟΔΟΣ", "οδος")}</div>,
    );
    expect(greek.querySelector("mark")?.textContent).toBe("ΟΔΟΣ");

    const { container: finalSigma } = render(
      <div>{highlightMatches("ΑΣ", "Σ")}</div>,
    );
    expect(finalSigma.querySelector("mark")?.textContent).toBe("Σ");

    const { container: overlapping } = render(
      <div>{highlightMatches("İİİ", "\u0307i")}</div>,
    );
    expect(overlapping.textContent).toBe("İİİ");
    expect(overlapping.querySelector("mark")?.textContent).toBe("İİİ");
  });

  it("coalesces adjacent matches into one mark", () => {
    const { container } = render(<div>{highlightMatches("aaaa", "a")}</div>);
    expect(container.querySelectorAll("mark")).toHaveLength(1);
    expect(container.querySelector("mark")?.textContent).toBe("aaaa");
  });

  it("finds the first displayed column containing the query", () => {
    expect(findCsvMatchColumn(["alpha", "needle", "needle-2"], "NEEDLE")).toBe(
      1,
    );
    expect(findCsvMatchColumn(["alpha", "beta"], "missing")).toBe(-1);
  });
});
