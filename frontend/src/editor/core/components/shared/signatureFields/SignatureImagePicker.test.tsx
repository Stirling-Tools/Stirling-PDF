// @vitest-environment jsdom
import { afterEach, describe, expect, onTestFinished, test, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { SignatureImagePicker } from "@editor/components/shared/signatureFields/SignatureImagePicker";
import { decodedImage } from "@editor/utils/decodedImages";

const saved = [
  { id: "a", label: "Drawn signature", dataUrl: "data:image/png;base64,AAAA" },
  { id: "b", label: "Initials", dataUrl: "data:image/png;base64,BBBB" },
];

function renderPicker(value?: File) {
  const onChange = vi.fn();
  const onPickStart = vi.fn();
  const onAdd = vi.fn();
  render(
    <MantineProvider>
      <SignatureImagePicker
        saved={saved}
        value={value}
        onChange={onChange}
        onPickStart={onPickStart}
        onAdd={onAdd}
      />
    </MantineProvider>,
  );
  return { onChange, onPickStart, onAdd };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("SignatureImagePicker", () => {
  test("offers every saved signature beside the add tile", () => {
    renderPicker();

    expect(
      screen.getByRole("button", { name: "Drawn signature" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Initials" })).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: "certSign.appearance.graphic.add",
      }),
    ).toBeTruthy();
  });

  test("asks for a new signature from the add tile", () => {
    const { onAdd } = renderPicker();

    fireEvent.click(
      screen.getByRole("button", { name: "certSign.appearance.graphic.add" }),
    );

    expect(onAdd).toHaveBeenCalled();
  });

  test("shows a new unsaved signature as the chosen tile", () => {
    globalThis.URL.createObjectURL = vi.fn(() => "blob:seal");
    globalThis.URL.revokeObjectURL = vi.fn();
    renderPicker(new File(["x"], "seal.png", { type: "image/png" }));

    expect(
      screen.getByRole("button", { name: "seal" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen
        .getByRole("button", { name: "Drawn signature" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  test("reports a saved pick at the click, before its image decodes", async () => {
    const { onChange, onPickStart } = renderPicker();

    fireEvent.click(screen.getByRole("button", { name: "Drawn signature" }));

    expect(onPickStart).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        onChange.mock.calls.length + screen.queryAllByRole("alert").length,
      ).toBe(1),
    );
  });

  test("drops an earlier pick that decodes after a later one", async () => {
    const decodes: (() => void)[] = [];
    // jsdom has no Image.decode, so a deferred one lets the test order the decodes.
    Object.defineProperty(HTMLImageElement.prototype, "decode", {
      configurable: true,
      value: () => new Promise<void>((resolve) => decodes.push(resolve)),
    });
    onTestFinished(() => {
      Reflect.deleteProperty(HTMLImageElement.prototype, "decode");
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      (callback) => callback(new Blob(["x"], { type: "image/png" })),
    );
    let latest = 0;
    const onChange = vi.fn();
    render(
      <MantineProvider>
        <SignatureImagePicker
          saved={saved}
          value={undefined}
          onChange={onChange}
          onPickStart={() => {
            const token = ++latest;
            return () => token === latest;
          }}
          onAdd={() => {}}
        />
      </MantineProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Drawn signature" }));
    fireEvent.click(screen.getByRole("button", { name: "Initials" }));
    await act(async () => decodes[1]());
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    await act(async () => decodes[0]());

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].name).toBe("Initials.png");
  });

  test("hands back the same file, image ready, when a signature is picked again", async () => {
    Object.defineProperty(HTMLImageElement.prototype, "decode", {
      configurable: true,
      value: () => Promise.resolve(),
    });
    onTestFinished(() => {
      Reflect.deleteProperty(HTMLImageElement.prototype, "decode");
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const toBlob = vi
      .spyOn(HTMLCanvasElement.prototype, "toBlob")
      .mockImplementation((callback) =>
        callback(new Blob(["x"], { type: "image/png" })),
      );
    const { onChange } = renderPicker();
    await waitFor(() => expect(toBlob).toHaveBeenCalledTimes(saved.length));

    for (const name of ["Drawn signature", "Initials", "Drawn signature"]) {
      fireEvent.click(screen.getByRole("button", { name }));
      await waitFor(() => expect(onChange).toHaveBeenCalled());
    }

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(3));
    const [first, , again] = onChange.mock.calls.map(([file]) => file);
    expect(again).toBe(first);
    expect(decodedImage(first)).toBeInstanceOf(HTMLImageElement);
    expect(toBlob).toHaveBeenCalledTimes(saved.length);
  });

  test("shows two rows of tiles until Show more", () => {
    const many = Array.from({ length: 6 }, (_, index) => ({
      id: `s${index}`,
      label: `Signature ${index}`,
      dataUrl: `data:image/png;base64,S${index}`,
    }));
    render(
      <MantineProvider>
        <SignatureImagePicker
          saved={many}
          value={undefined}
          onChange={() => {}}
          onAdd={() => {}}
          leadingTiles={<button type="button">Your name</button>}
        />
      </MantineProvider>,
    );
    const shown = () =>
      screen
        .getAllByRole("button", { name: /^Signature / })
        .map((tile) => tile.getAttribute("aria-label"));

    expect(shown()).toEqual([
      "Signature 0",
      "Signature 1",
      "Signature 2",
      "Signature 3",
    ]);

    fireEvent.click(
      screen.getByRole("button", {
        name: "certSign.appearance.graphic.showMore",
      }),
    );
    expect(shown()).toHaveLength(6);

    fireEvent.click(
      screen.getByRole("button", {
        name: "certSign.appearance.graphic.showLess",
      }),
    );
    expect(shown()).toHaveLength(4);
  });

  test("offers no Show more while everything fits", () => {
    renderPicker();
    expect(
      screen.queryByRole("button", {
        name: "certSign.appearance.graphic.showMore",
      }),
    ).toBeNull();
  });
});
