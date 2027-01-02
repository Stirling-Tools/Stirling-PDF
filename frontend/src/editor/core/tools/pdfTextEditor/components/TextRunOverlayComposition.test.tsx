import { MantineProvider } from "@mantine/core";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TextRunOverlay } from "@editor/tools/pdfTextEditor/components/TextRunOverlay";
import { readOverlayText } from "@editor/tools/pdfTextEditor/util/overlayPainter";
import { DisplayTransform } from "@editor/tools/pdfTextEditor/model/DisplayTransform";
import type { TextRunSnapshot } from "@editor/tools/pdfTextEditor/types";

const CHAR_PX = 6;

// jsdom has no innerText setter, so the plain-text paint is spelled out with
// the <br>s a browser would make of it.
vi.mock(
  "@editor/tools/pdfTextEditor/util/overlayPainter",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    paintPlainText: (el: HTMLElement, text: string) =>
      el.replaceChildren(
        ...text
          .split("\n")
          .flatMap((line, i) => [
            ...(i > 0 ? [document.createElement("br")] : []),
            document.createTextNode(line),
          ]),
      ),
  }),
);

vi.mock(
  "@editor/tools/pdfTextEditor/util/textMetrics",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    measureFontMetrics: () => ({ ascent: 9, descent: 3 }),
    measureMaxLineWidth: (text: string) => text.length * CHAR_PX,
    measureAdvancePx: (text: string) => text.length * CHAR_PX,
    measureLongestTokenWidth: (text: string) => text.length * CHAR_PX,
  }),
);

// jsdom lays nothing out, so a range has no rects to read.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const PAGE_WIDTH = 200;
const LEFT = 40;

function run(text: string): TextRunSnapshot {
  return {
    id: "r1",
    pageIndex: 0,
    bounds: { x: LEFT, y: 700, width: text.length * CHAR_PX, height: 12 },
    matrix: { a: 1, b: 0, c: 0, d: 1, e: LEFT, f: 700 },
    text,
    fontId: "base14:Helvetica",
    fontSize: 10,
    fill: { r: 0, g: 0, b: 0, a: 255 },
    fontSubset: false,
  };
}

let editedTexts: string[] = [];

function Harness({ text }: { text: string }) {
  const [current, setCurrent] = useState(text);
  const edit = (next: string) => {
    editedTexts.push(next);
    setCurrent(next);
  };
  return (
    <TextRunOverlay
      run={run(current)}
      pageHeight={792}
      pageWidth={PAGE_WIDTH}
      transform={DisplayTransform.identity(PAGE_WIDTH, 792)}
      scale={1}
      widthMode="grow"
      selected={false}
      onSelect={() => {}}
      onEdit={edit}
    />
  );
}

/** The pristine state is what makes the overlay's own glyphs invisible. */
function showsNoGlyphs(box: HTMLElement): boolean {
  return box.classList.contains("is-pristine");
}

function renderRun(text: string) {
  editedTexts = [];
  render(
    <MantineProvider env="test">
      <Harness text={text} />
    </MantineProvider>,
  );
  const box = screen.getByTestId("pdf-editor-run-r1");
  act(() => {
    fireEvent.focus(box);
  });
  return box;
}

/** Put `text` in the box and fire the input the browser sends for it. */
function input(box: HTMLElement, text: string): void {
  act(() => {
    box.textContent = text;
    window.getSelection()!.selectAllChildren(box);
    window.getSelection()!.collapseToEnd();
    fireEvent.input(box);
  });
}

function startComposition(box: HTMLElement): void {
  act(() => {
    fireEvent.compositionStart(box);
  });
}

const TEXT = "Hello";

describe("IME composition in the run overlay", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("leaves a focused run's glyphs to the page until something is typed", () => {
    const box = renderRun(TEXT);
    expect(showsNoGlyphs(box)).toBe(true);
    expect(box.style.color).toBe("transparent");
  });

  it("paints the overlay's own glyphs while a composition is open", () => {
    const box = renderRun(TEXT);
    startComposition(box);
    // Nothing is committed until compositionend, so the page bitmap still
    // shows the pre-edit text's absence: the overlay has to draw it.
    expect(showsNoGlyphs(box)).toBe(false);
    expect(box.style.color).not.toBe("transparent");
    expect(box.style.backgroundColor).not.toBe("transparent");
  });

  it("does not commit an edit for each intermediate composition step", () => {
    const box = renderRun(TEXT);
    startComposition(box);
    input(box, "ㄨ");
    input(box, "ㄨㄛ");
    expect(editedTexts).toEqual([]);
  });

  it("commits the composed string once and hands the glyphs back to the page", () => {
    const box = renderRun(TEXT);
    startComposition(box);
    input(box, "ㄨㄛ");
    act(() => {
      box.textContent = "我";
      fireEvent.compositionEnd(box);
    });
    expect(editedTexts).toEqual(["我"]);
    expect(readOverlayText(box)).toBe("我");
    expect(showsNoGlyphs(box)).toBe(true);
  });

  it("widens the box so the overflowing pre-edit text stays visible", () => {
    const box = renderRun(TEXT);
    const before = parseFloat(box.style.width);
    startComposition(box);
    input(box, "Hello universe");
    expect(parseFloat(box.style.width)).toBeGreaterThan(before);
    expect(editedTexts).toEqual([]);
  });

  it("drops the composition-only width when the composition ends", () => {
    const box = renderRun(TEXT);
    const before = parseFloat(box.style.width);
    startComposition(box);
    input(box, "Hello universe");
    expect(parseFloat(box.style.width)).toBeGreaterThan(before);
    act(() => {
      // The user cancels the composition: the pre-edit text comes back.
      box.textContent = TEXT;
      fireEvent.compositionEnd(box);
    });
    expect(parseFloat(box.style.width)).toBe(before);
  });

  it("hands the glyphs back when the run blurs mid-composition", () => {
    const box = renderRun(TEXT);
    startComposition(box);
    act(() => {
      fireEvent.blur(box);
    });
    expect(showsNoGlyphs(box)).toBe(true);
  });
});
