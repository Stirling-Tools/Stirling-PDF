// @vitest-environment jsdom
import { act, createRef } from "react";
import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PdfAnnotationSubtype } from "@embedpdf/models";
import { SignatureAPIBridge } from "@editor/components/viewer/SignatureAPIBridge";
import type { SignatureAPI } from "@editor/components/viewer/viewerTypes";
import type { SignParameters } from "@editor/hooks/tools/sign/useSignParameters";

const mocks = vi.hoisted(() => {
  let annotationListener: ((event: unknown) => void) | undefined;
  let activeTool: { id: string } | null = null;
  const signatureConfig: Pick<
    SignParameters,
    "signatureType" | "signatureData"
  > = {
    signatureType: "image",
    signatureData: "data:image/png;base64,test",
  };
  const annotationApi = {
    setActiveTool: vi.fn((id: string | null) => {
      activeTool = id ? { id } : null;
    }),
    getActiveTool: vi.fn(() => activeTool),
    setToolDefaults: vi.fn(),
    onAnnotationEvent: vi.fn((listener: (event: unknown) => void) => {
      annotationListener = listener;
      return vi.fn();
    }),
  };

  return {
    annotationApi,
    documentReady: true,
    stampPlacementRequested: false,
    emitAnnotation: (event: unknown) => annotationListener?.(event),
    resetActiveTool: () => {
      activeTool = null;
    },
    signature: {
      signatureConfig,
      placementSize: { width: 120, height: 60 },
      storeImageData: vi.fn(),
      setPlacementSize: vi.fn(),
      setSignaturesApplied: vi.fn(),
      setSignatureApiReady: vi.fn(),
    },
  };
});

vi.mock("@embedpdf/plugin-annotation/react", () => ({
  useAnnotationCapability: () => ({ provides: mocks.annotationApi }),
}));

vi.mock("@editor/contexts/SignatureContext", () => ({
  useSignature: () => ({
    placedTextSessionRef: { current: null },
    ...mocks.signature,
    isPlacementMode: true,
    isStampPlacementRequested: mocks.stampPlacementRequested,
    isApplyingSignatures: false,
  }),
}));

vi.mock("@editor/components/viewer/hooks/useDocumentReady", () => ({
  useDocumentReady: () => mocks.documentReady,
}));

vi.mock("@editor/components/viewer/hooks/usePlacedSignatureTracking", () => ({
  usePlacedSignatureTracking: vi.fn(),
}));

describe("SignatureAPIBridge", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resetActiveTool();
    mocks.documentReady = true;
    mocks.stampPlacementRequested = false;
    mocks.signature.signatureConfig = {
      signatureType: "image",
      signatureData: "data:image/png;base64,test",
    };
    mocks.signature.placementSize = { width: 120, height: 60 };
  });

  it("does not retain sizes from Annotate image stamps", () => {
    render(<SignatureAPIBridge ref={createRef<SignatureAPI>()} />);

    act(() => {
      mocks.emitAnnotation({
        type: "create",
        annotation: {
          id: "annotate-stamp",
          type: PdfAnnotationSubtype.STAMP,
          rect: { size: { width: 200, height: 100 } },
          subject: "Stamp",
        },
      });
      mocks.emitAnnotation({
        type: "update",
        annotation: {
          id: "annotate-stamp",
          type: PdfAnnotationSubtype.STAMP,
          rect: { size: { width: 300, height: 150 } },
          subject: "Stamp",
        },
      });
    });

    expect(mocks.signature.setPlacementSize).not.toHaveBeenCalled();
    expect(mocks.signature.setSignaturesApplied).not.toHaveBeenCalled();
  });

  it("sets defaults before activating and refreshes the native stamp preview", async () => {
    const ref = createRef<SignatureAPI>();
    const rendered = render(<SignatureAPIBridge ref={ref} isSignMode />);
    await waitFor(() => expect(ref.current).not.toBeNull());

    vi.clearAllMocks();
    mocks.stampPlacementRequested = true;
    await act(async () => ref.current?.activateSignaturePlacementMode());

    const defaultsOrder =
      mocks.annotationApi.setToolDefaults.mock.invocationCallOrder[0];
    const stampActivation =
      mocks.annotationApi.setActiveTool.mock.calls.findIndex(
        ([id]) => id === "stamp",
      );
    expect(stampActivation).toBeGreaterThanOrEqual(0);
    expect(defaultsOrder).toBeLessThan(
      mocks.annotationApi.setActiveTool.mock.invocationCallOrder[
        stampActivation
      ],
    );

    vi.clearAllMocks();
    mocks.signature.placementSize = { width: 132, height: 66 };
    rendered.rerender(<SignatureAPIBridge ref={ref} isSignMode />);

    await waitFor(() => {
      expect(mocks.annotationApi.setToolDefaults).toHaveBeenCalledWith(
        "stamp",
        expect.objectContaining({ imageSize: { width: 132, height: 66 } }),
      );
      expect(mocks.annotationApi.setActiveTool).toHaveBeenCalledWith(null);
      expect(mocks.annotationApi.setActiveTool).toHaveBeenCalledWith("stamp");
    });
  });

  it("arms the stamp once the document is ready when placement was asked for before it", async () => {
    mocks.documentReady = false;
    mocks.stampPlacementRequested = true;
    const ref = createRef<SignatureAPI>();
    const rendered = render(<SignatureAPIBridge ref={ref} />);
    await waitFor(() => expect(ref.current).not.toBeNull());

    await act(async () => ref.current?.activateSignaturePlacementMode());
    expect(mocks.annotationApi.setActiveTool).not.toHaveBeenCalledWith("stamp");

    mocks.documentReady = true;
    rendered.rerender(<SignatureAPIBridge ref={ref} />);

    await waitFor(() =>
      expect(mocks.annotationApi.getActiveTool()).toEqual({ id: "stamp" }),
    );
  });

  it("arms on mount when placement is already requested, as after a file switch", async () => {
    mocks.stampPlacementRequested = true;
    render(<SignatureAPIBridge ref={createRef<SignatureAPI>()} />);

    await waitFor(() =>
      expect(mocks.annotationApi.getActiveTool()).toEqual({ id: "stamp" }),
    );
  });

  describe("outside sign mode", () => {
    const uploaded = mocks.signature.signatureConfig;
    const stampImages = () =>
      mocks.annotationApi.setToolDefaults.mock.calls.map(
        ([, defaults]) => (defaults as { imageSrc?: string }).imageSrc,
      );

    beforeEach(() => {
      mocks.signature.signatureConfig = {
        signatureType: "image",
        signatureData: "",
      };
    });

    it("gives armed placement the image that arrives after it", async () => {
      mocks.stampPlacementRequested = true;
      const ref = createRef<SignatureAPI>();
      const rendered = render(<SignatureAPIBridge ref={ref} />);
      await waitFor(() => expect(ref.current).not.toBeNull());
      await act(async () => ref.current?.activateSignaturePlacementMode());
      expect(stampImages()).not.toContain(uploaded.signatureData);

      mocks.signature.signatureConfig = uploaded;
      rendered.rerender(<SignatureAPIBridge ref={ref} />);

      await waitFor(() =>
        expect(stampImages()).toContain(uploaded.signatureData),
      );
      expect(mocks.annotationApi.getActiveTool()?.id).toBe("stamp");
    });

    it("leaves stamp defaults alone when placement was armed elsewhere", async () => {
      const ref = createRef<SignatureAPI>();
      const rendered = render(<SignatureAPIBridge ref={ref} />);
      await waitFor(() => expect(ref.current).not.toBeNull());

      mocks.signature.signatureConfig = uploaded;
      rendered.rerender(<SignatureAPIBridge ref={ref} />);

      await act(async () => {});
      expect(mocks.annotationApi.setToolDefaults).not.toHaveBeenCalled();
      expect(mocks.annotationApi.setActiveTool).not.toHaveBeenCalled();
    });
  });
});
