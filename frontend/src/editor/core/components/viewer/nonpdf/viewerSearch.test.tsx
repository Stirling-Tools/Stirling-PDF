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

  it("finds the first displayed column containing the query", () => {
    expect(findCsvMatchColumn(["alpha", "needle", "needle-2"], "NEEDLE")).toBe(
      1,
    );
    expect(findCsvMatchColumn(["alpha", "beta"], "missing")).toBe(-1);
  });
});
