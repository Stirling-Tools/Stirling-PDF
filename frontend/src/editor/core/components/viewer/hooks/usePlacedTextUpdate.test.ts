// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { PdfAnnotationSubtype } from "@embedpdf/models";
import {
  resizeFromTextStart,
  usePlacedTextUpdate,
} from "@editor/components/viewer/hooks/usePlacedTextUpdate";
import { expectConsole } from "@editor/tests/failOnConsole";
import {
  DEFAULT_PARAMETERS,
  type SignParameters,
} from "@editor/hooks/tools/sign/useSignParameters";

interface FakeStamp {
  id: string;
  type: number;
  subject: string;
  pageIndex: number;
  rect: {
    origin: { x: number; y: number };
    size: { width: number; height: number };
  };
}
interface FakeEvent {
  type: string;
  committed: boolean;
  annotation: FakeStamp;
}

const fake = vi.hoisted(() => {
  const listeners = new Set<(event: FakeEvent) => void>();
  const onPage = new Map<string, FakeStamp>();
  const purged: string[] = [];
  const stateListeners = new Set<() => void>();
  const state = { hasPendingChanges: false };
  const selected: string[] = [];
  const drawing = { fails: false };
  const emit = (event: FakeEvent) =>
    [...listeners].forEach((listener) => listener(event));
  return {
    listeners,
    onPage,
    purged,
    selected,
    drawing,
    emit,
    setPending: (pending: boolean) => {
      state.hasPendingChanges = pending;
      [...stateListeners].forEach((listener) => listener());
    },
    signature: {
      signatureConfig: undefined as SignParameters | undefined,
      storeImageData: () => {},
      setSignaturesApplied: () => {},
      placedTextSessionRef: { current: null as symbol | null },
    },
    annotationApi: {
      onAnnotationEvent: (listener: (event: FakeEvent) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      getState: () => state,
      onStateChange: (listener: () => void) => {
        stateListeners.add(listener);
        return () => stateListeners.delete(listener);
      },
      getSelectedAnnotations: () => selected.map((id) => ({ object: { id } })),
      setSelection: (ids: string[]) => {
        selected.splice(0, selected.length, ...ids);
      },
      getAnnotationById: (id: string) => {
        const object = onPage.get(id);
        return object ? { object, commitState: "synced" } : null;
      },
      createAnnotation: (_page: number, annotation: FakeStamp) => {
        onPage.set(annotation.id, annotation);
        emit({ type: "create", committed: false, annotation });
      },
      deleteAnnotation: (_page: number, id: string) => {
        const annotation = onPage.get(id)!;
        onPage.delete(id);
        selected.length = 0;
        emit({ type: "delete", committed: false, annotation });
      },
    },
    historyApi: {
      purgeByMetadata: (
        matches: (metadata: { annotationIds: string[] }) => boolean,
      ) => {
        for (const id of ["placed", ...onPage.keys()]) {
          if (matches({ annotationIds: [id] })) purged.push(id);
        }
      },
    },
    registry: {
      getStore: () => ({
        getState: () => ({
          core: {
            activeDocumentId: "doc",
            documents: {
              doc: {
                document: {
                  pages: [{ rotation: 0, size: { width: 600, height: 800 } }],
                },
              },
            },
          },
        }),
      }),
    },
  };
});

vi.mock("@embedpdf/core/react", () => ({
  useRegistry: () => ({ registry: fake.registry }),
}));
vi.mock("@embedpdf/plugin-annotation/react", () => ({
  useAnnotationCapability: () => ({ provides: fake.annotationApi }),
}));
vi.mock("@embedpdf/plugin-history/react", () => ({
  useHistoryCapability: () => ({ provides: fake.historyApi }),
}));
vi.mock("@editor/components/viewer/hooks/useDocumentReady", () => ({
  useDocumentReady: () => true,
}));
vi.mock("@editor/contexts/SignatureContext", async (original) => ({
  ...(await original<typeof import("@editor/contexts/SignatureContext")>()),
  useSignature: () => fake.signature,
}));
vi.mock("@editor/components/viewer/textStampImage", () => ({
  createTextStampImage: ({ signerName = "" }: { signerName?: string }) =>
    fake.drawing.fails
      ? null
      : {
          dataUrl: "data:image/png;base64,AA==",
          displayWidth: 10 * signerName.length,
          displayHeight: 20,
        },
}));

const PAGE = { width: 600, height: 800 };
const RECT = { origin: { x: 100, y: 200 }, size: { width: 50, height: 20 } };

describe("resizeFromTextStart", () => {
  test.each([
    [0, { x: 100, y: 200 }],
    [1, { x: 70, y: 200 }],
    [2, { x: 70, y: 180 }],
    [3, { x: 100, y: 180 }],
  ])("keeps the text's first corner at %i quarter turns", (turns, origin) => {
    const size = { width: 80, height: 40 };
    expect(resizeFromTextStart(RECT, size, turns, PAGE)).toEqual({
      origin,
      size,
    });
  });

  test("moves text back onto the page when it would run off the edge", () => {
    const size = { width: 550, height: 20 };
    expect(resizeFromTextStart(RECT, size, 0, PAGE).origin).toEqual({
      x: 50,
      y: 200,
    });
  });
});

describe("usePlacedTextUpdate", () => {
  const text = (signerName: string) => ({
    ...DEFAULT_PARAMETERS,
    signatureType: "text" as const,
    signerName,
  });
  const texts = () => [...fake.onPage.values()].map((stamp) => stamp.subject);

  function placeText() {
    fake.signature.signatureConfig = text("Hi");
    const hook = renderHook(() => usePlacedTextUpdate());
    fake.annotationApi.createAnnotation(0, {
      id: "placed",
      type: PdfAnnotationSubtype.STAMP,
      subject: "Text Signature - Hi",
      pageIndex: 0,
      rect: { origin: { x: 100, y: 200 }, size: { width: 20, height: 20 } },
    });
    return hook.result.current;
  }

  /** Starts a redraw and waits for the new stamp to join the old one. */
  async function startRedraw(update: ReturnType<typeof placeText>) {
    act(() => update.updatePlacedText(text("Hi there")));
    await vi.waitFor(() => expect(fake.onPage.size).toBe(2));
    return [...fake.onPage.values()][1];
  }

  beforeEach(() => {
    fake.listeners.clear();
    fake.onPage.clear();
    fake.purged.length = 0;
    fake.selected.length = 0;
    fake.drawing.fails = false;
    fake.setPending(false);
    fake.signature.placedTextSessionRef.current = Symbol("session");
  });

  test("settles only once the redrawn stamp is the only one", async () => {
    const update = placeText();
    const redrawn = await startRedraw(update);
    let settled = false;
    const settling = update.settlePlacedText().then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    fake.emit({ type: "create", committed: true, annotation: redrawn });
    await settling;
    expect(texts()).toEqual(["Text Signature - Hi there"]);
    expect(fake.purged).toContain("placed");
  });

  test("creates the redrawn stamp only once earlier writes are done", async () => {
    const update = placeText();
    fake.setPending(true);
    act(() => update.updatePlacedText(text("Hi there")));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(texts()).toEqual(["Text Signature - Hi"]);

    fake.setPending(false);
    await vi.waitFor(() => expect(fake.onPage.size).toBe(2));
  });

  test("starts from where the user moved the stamp during the wait", async () => {
    const update = placeText();
    fake.setPending(true);
    act(() => update.updatePlacedText(text("Hi there")));
    await new Promise(setImmediate);
    const placed = fake.onPage.get("placed")!;
    fake.onPage.set("placed", {
      ...placed,
      rect: { ...placed.rect, origin: { x: 300, y: 200 } },
    });

    fake.setPending(false);
    await vi.waitFor(() => expect(fake.onPage.size).toBe(2));
    expect([...fake.onPage.values()][1].rect.origin).toEqual({
      x: 300,
      y: 200,
    });
  });

  test.each([
    ["returns to its corner", undefined, { x: 100, y: 200 }],
    ["stays where the user moved it", { x: 40, y: 300 }, { x: 40, y: 300 }],
  ])(
    "text the page edge pushed back %s once it is short again",
    async (_outcome, movedTo, expected) => {
      const update = placeText();
      const redrawAs = async (signerName: string) => {
        act(() => update.updatePlacedText(text(signerName)));
        await vi.waitFor(() => expect(fake.onPage.size).toBe(2));
        const redrawn = [...fake.onPage.values()][1];
        fake.emit({ type: "create", committed: true, annotation: redrawn });
        await update.settlePlacedText();
        return redrawn;
      };
      const pushed = await redrawAs("x".repeat(55));
      expect(pushed.rect.origin).toEqual({ x: 50, y: 200 });
      if (movedTo) {
        fake.onPage.set(pushed.id, {
          ...pushed,
          rect: { ...pushed.rect, origin: movedTo },
        });
      }

      const shortened = await redrawAs("Hi");
      expect(shortened.rect).toEqual({
        origin: expected,
        size: { width: 20, height: 20 },
      });
    },
  );

  test("redraws again when the user moves the old stamp mid-swap", async () => {
    const update = placeText();
    const outdated = await startRedraw(update);
    const placed = fake.onPage.get("placed")!;
    const origin = { x: 300, y: 200 };
    fake.onPage.set("placed", { ...placed, rect: { ...placed.rect, origin } });
    fake.emit({ type: "create", committed: true, annotation: outdated });

    await vi.waitFor(() => {
      expect(fake.onPage.size).toBe(2);
      expect(fake.onPage.has(outdated.id)).toBe(false);
    });
    const redrawn = [...fake.onPage.values()][1];
    fake.emit({ type: "create", committed: true, annotation: redrawn });
    await update.settlePlacedText();
    expect([...fake.onPage.values()]).toEqual([redrawn]);
    expect(redrawn.rect.origin).toEqual(origin);
  });

  test("a slow write fails the settle, and the redraw still follows it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const update = placeText();
      fake.setPending(true);
      act(() => update.updatePlacedText(text("Hi there")));
      const settling = expect(update.settlePlacedText()).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(25_000);
      await settling;
      expect(texts()).toEqual(["Text Signature - Hi"]);

      fake.setPending(false);
      while (fake.onPage.size < 2) await new Promise(setImmediate);
      expect(texts()).toContain("Text Signature - Hi there");
    } finally {
      vi.useRealTimers();
    }
  });

  test("keeps the old stamp and its history when undo removes the new one", async () => {
    const update = placeText();
    const redrawn = await startRedraw(update);
    fake.annotationApi.deleteAnnotation(0, redrawn.id);
    await update.settlePlacedText();
    expect(texts()).toEqual(["Text Signature - Hi"]);
    expect(fake.purged).not.toContain("placed");
  });

  test("fails the settle while the new stamp cannot be written, then recovers", async () => {
    expectConsole.error(/Could not update the placed text/);
    const update = placeText();
    const nextRedraw = async () => {
      while (fake.onPage.size < 2) await new Promise(setImmediate);
      return [...fake.onPage.values()][1];
    };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      act(() => update.updatePlacedText(text("Hi there")));
      await nextRedraw();
      await vi.runAllTimersAsync();
      expect(texts()).toEqual(["Text Signature - Hi"]);
      expect(fake.purged).not.toContain("placed");

      const failing = expect(update.settlePlacedText()).rejects.toThrow();
      await nextRedraw();
      await vi.runAllTimersAsync();
      await failing;
      expect(texts()).toEqual(["Text Signature - Hi"]);

      const settling = update.settlePlacedText();
      const redrawn = await nextRedraw();
      fake.emit({ type: "create", committed: true, annotation: redrawn });
      await settling;
    } finally {
      vi.useRealTimers();
    }
    expect(texts()).toEqual(["Text Signature - Hi there"]);
  });

  test("retries a failed redraw even with another annotation selected", async () => {
    expectConsole.error(/Could not update the placed text/);
    const update = placeText();
    fake.drawing.fails = true;
    act(() => update.updatePlacedText(text("Hi there")));
    await expect(update.settlePlacedText()).rejects.toThrow();
    expect(texts()).toEqual(["Text Signature - Hi"]);

    fake.drawing.fails = false;
    fake.selected.push("other");
    const settling = update.settlePlacedText();
    await vi.waitFor(() => expect(fake.onPage.size).toBe(2));
    const redrawn = [...fake.onPage.values()][1];
    fake.emit({ type: "create", committed: true, annotation: redrawn });
    await settling;
    expect(texts()).toEqual(["Text Signature - Hi there"]);
    expect(fake.selected).toEqual(["other"]);
  });

  test("ignores settings changed while another annotation is selected", async () => {
    const update = placeText();
    fake.selected.push("other");
    update.updatePlacedText(text("Hi there"));
    await update.settlePlacedText();
    expect(texts()).toEqual(["Text Signature - Hi"]);
  });

  test("fails the settle until the old stamp is really gone", async () => {
    expectConsole.error(/Could not update the placed text/);
    const update = placeText();
    const redrawn = await startRedraw(update);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      fake.setPending(true);
      fake.emit({ type: "create", committed: true, annotation: redrawn });
      const failing = expect(update.settlePlacedText()).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(15_000);
      await failing;
    } finally {
      vi.useRealTimers();
    }
    fake.setPending(false);
    await update.settlePlacedText();
    expect([...fake.onPage.values()]).toEqual([redrawn]);
  });

  test("clearing the text keeps the last one and does not fail the settle", async () => {
    const update = placeText();
    update.updatePlacedText(text("  "));
    await update.settlePlacedText();
    expect(texts()).toEqual(["Text Signature - Hi"]);
  });

  test("leaves text placed outside the current session alone", async () => {
    fake.signature.placedTextSessionRef.current = null;
    const bySign = placeText();
    fake.signature.placedTextSessionRef.current = Symbol("add text");
    bySign.updatePlacedText(text("Hi there"));
    await bySign.settlePlacedText();
    expect(texts()).toEqual(["Text Signature - Hi"]);
  });

  test("leaves text from an earlier session alone", async () => {
    const update = placeText();
    fake.signature.placedTextSessionRef.current = Symbol("reopened");
    update.updatePlacedText(text("Hi there"));
    await update.settlePlacedText();
    expect(texts()).toEqual(["Text Signature - Hi"]);
  });
});
