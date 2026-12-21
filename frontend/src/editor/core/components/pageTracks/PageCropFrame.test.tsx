// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import { PageCropFrame } from "@editor/components/pageTracks/PageCropFrame";
import {
  CropPreviewContext,
  createCropPreviewStore,
  type CropPreviewStore,
} from "@editor/components/pageTracks/cropPreview";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (_key: string, fallback: string) => fallback }),
}));

function frame(
  store: CropPreviewStore,
  selected: boolean,
  onCrop: (crop: unknown) => void,
) {
  return (
    <CropPreviewContext.Provider value={store}>
      <div>
        <PageCropFrame
          image={null}
          rotation={0}
          size={{ width: 612, height: 792 }}
          crop={undefined}
          selected={selected}
          onCrop={onCrop}
        />
      </div>
    </CropPreviewContext.Provider>
  );
}

function show(store: CropPreviewStore, onCrop = vi.fn()) {
  const view = render(frame(store, true, onCrop));
  const handle = view.container.querySelector('[data-corner="nw"]');
  if (!(handle instanceof HTMLElement)) throw new Error("no crop handle");
  handle.setPointerCapture = vi.fn();
  return { ...view, handle };
}

describe("PageCropFrame", () => {
  it("takes its drag preview off the selection when it unmounts mid-drag", () => {
    const store = createCropPreviewStore();
    const { handle, unmount } = show(store);
    fireEvent.pointerDown(handle, { pointerId: 1 });
    expect(store.get()).not.toBeNull();

    unmount();

    expect(store.get()).toBeNull();
  });

  it("leaves a preview another page published", () => {
    const store = createCropPreviewStore();
    const { handle, unmount } = show(store);
    fireEvent.pointerDown(handle, { pointerId: 1 });
    const other = {
      crop: { x: 0.2, y: 0.2, width: 0.5, height: 0.5 },
      size: { width: 612, height: 792 },
    };
    act(() => store.set(other));

    unmount();

    expect(store.get()).toBe(other);
  });

  it("keeps the page's crop when the gesture is cancelled", () => {
    const store = createCropPreviewStore();
    const onCrop = vi.fn();
    const { handle } = show(store, onCrop);
    fireEvent.pointerDown(handle, { pointerId: 1 });

    fireEvent.pointerCancel(handle, { pointerId: 1 });

    expect(onCrop).not.toHaveBeenCalled();
    expect(store.get()).toBeNull();
  });

  it("clears its preview on release after the page is deselected mid-drag", () => {
    const store = createCropPreviewStore();
    const onCrop = vi.fn();
    const { handle, rerender } = show(store, onCrop);
    fireEvent.pointerDown(handle, { pointerId: 1 });
    rerender(frame(store, false, onCrop));

    fireEvent.pointerUp(handle, { pointerId: 1 });

    expect(store.get()).toBeNull();
    expect(onCrop).toHaveBeenCalled();
  });
});
