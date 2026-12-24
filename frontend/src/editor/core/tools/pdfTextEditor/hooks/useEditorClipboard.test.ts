// @vitest-environment jsdom
import { describe, expect, test, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useEditorClipboard } from "@editor/tools/pdfTextEditor/hooks/useEditorClipboard";

function paste(text: string, files: File[] = []): Event {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { getData: () => text, files },
  });
  document.body.dispatchEvent(event);
  return event;
}

const screenshot = () =>
  new File([new Uint8Array([137, 80, 78, 71])], "image.png", {
    type: "image/png",
  });

function setup(enabled: boolean) {
  const insertPastedText = vi.fn();
  const insertPastedImage = vi.fn();
  const hook = renderHook(
    ({ on }) =>
      useEditorClipboard({
        enabled: on,
        hasSelection: () => true,
        getSelectedText: () => "picked",
        deleteSelection: vi.fn(),
        insertPastedText,
        insertPastedImage,
      }),
    { initialProps: { on: enabled } },
  );
  return { insertPastedText, insertPastedImage, hook };
}

describe("clipboard while the editor is off screen", () => {
  test("a paste reaches the document while the editor shows", () => {
    const { insertPastedText, hook } = setup(true);
    paste("hello");
    expect(insertPastedText).toHaveBeenCalledWith("hello", false);
    hook.unmount();
  });

  test("a paste in another view leaves the hidden document alone", () => {
    const { insertPastedText, hook } = setup(false);
    paste("hello");
    expect(insertPastedText).not.toHaveBeenCalled();
    hook.unmount();
  });

  test("switching away stops listening, switching back starts again", () => {
    const { insertPastedText, hook } = setup(true);
    hook.rerender({ on: false });
    paste("away");
    expect(insertPastedText).not.toHaveBeenCalled();
    hook.rerender({ on: true });
    paste("back");
    expect(insertPastedText).toHaveBeenCalledWith("back", false);
    hook.unmount();
  });
});

describe("pasting an image", () => {
  test("an image-only clipboard inserts the image", () => {
    const { insertPastedText, insertPastedImage, hook } = setup(true);
    const image = screenshot();
    const event = paste("", [image]);
    expect(insertPastedImage).toHaveBeenCalledWith(image);
    expect(insertPastedText).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
    hook.unmount();
  });

  test("text on the clipboard wins over an image beside it", () => {
    const { insertPastedText, insertPastedImage, hook } = setup(true);
    paste("from Word", [screenshot()]);
    expect(insertPastedText).toHaveBeenCalledWith("from Word", false);
    expect(insertPastedImage).not.toHaveBeenCalled();
    hook.unmount();
  });

  test("a clipboard holding only non-image files is left alone", () => {
    const { insertPastedImage, hook } = setup(true);
    const event = paste("", [
      new File(["x"], "notes.txt", { type: "text/plain" }),
    ]);
    expect(insertPastedImage).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    hook.unmount();
  });
});

describe("copying out of a document whose rights forbid it", () => {
  function press(key: string): Event {
    const event = new KeyboardEvent("keydown", {
      key,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(event);
    return event;
  }

  test.each([
    ["c", false],
    ["x", false],
    ["c", true],
  ])("Ctrl+%s with copying allowed %s", (key, allowed) => {
    const getSelectedText = vi.fn(() => "secret");
    const deleteSelection = vi.fn();
    const hook = renderHook(() =>
      useEditorClipboard({
        enabled: true,
        hasSelection: () => true,
        getSelectedText,
        canCopy: () => allowed,
        deleteSelection,
        insertPastedText: vi.fn(),
        insertPastedImage: vi.fn(),
      }),
    );
    const event = press(key);
    expect(event.defaultPrevented).toBe(!allowed);
    expect(getSelectedText).toHaveBeenCalledTimes(allowed ? 1 : 0);
    expect(deleteSelection).not.toHaveBeenCalled();
    hook.unmount();
  });
});
