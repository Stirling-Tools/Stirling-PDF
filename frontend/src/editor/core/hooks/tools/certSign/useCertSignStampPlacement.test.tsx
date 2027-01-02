// @vitest-environment jsdom
import { useState } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useCertSignStampPlacement } from "@editor/hooks/tools/certSign/useCertSignStampPlacement";
import {
  defaultParameters,
  type CertSignParameters,
} from "@editor/hooks/tools/certSign/useCertSignParameters";

const mocks = vi.hoisted(() => ({
  layout: vi.fn(),
  centrePagePoint: vi.fn(),
  setGuide: vi.fn(),
}));
vi.mock("react-i18next", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock("@editor/contexts/NavigationContext", () => ({
  useNavigation: () => ({ workbench: "viewer", setWorkbench: vi.fn() }),
}));
vi.mock("@editor/contexts/ViewerContext", () => {
  const scrollActions = { centrePagePoint: mocks.centrePagePoint };
  return {
    useViewer: () => ({
      activeFileId: null,
      setActiveFileId: vi.fn(),
      scrollActions,
    }),
  };
});
vi.mock("@editor/contexts/SignatureFieldPickerContext", () => ({
  useSignatureFieldPicker: () => ({ setGuide: mocks.setGuide }),
}));
vi.mock("@editor/hooks/signing/useOfferSignatureFields", () => ({
  useOfferSignatureFields: vi.fn(),
}));
vi.mock("@editor/hooks/tools/certSign/useSignatureLogo", () => ({
  useSignatureLogo: () => null,
}));
vi.mock("@editor/hooks/tools/certSign/useImageFile", () => ({
  useImageFile: () => null,
}));
vi.mock("@editor/services/signatureStampPreview", async (original) => ({
  ...(await original<object>()),
  renderStampPreview: () => "preview",
}));
vi.mock("@editor/services/signatureFieldLayout", async (original) => ({
  ...(await original<object>()),
  readSignatureLayout: mocks.layout,
}));

const page = { x: 0, y: 0, width: 600, height: 800 };
const box = { x: 0, y: 0, width: 100, height: 40 };
const file = new File(["%PDF"], "request.pdf", { type: "application/pdf" });

function usePlacement(
  initial: Partial<CertSignParameters>,
  excludeFields: string[] = [],
) {
  const [parameters, setParameters] = useState<CertSignParameters>({
    ...defaultParameters,
    signMode: "AUTO",
    showSignature: true,
    ...initial,
  });
  const [change] = useState(
    () =>
      <K extends keyof CertSignParameters>(
        key: K,
        value: CertSignParameters[K],
      ) =>
        setParameters((current) => ({ ...current, [key]: value })),
  );
  const placement = useCertSignStampPlacement({
    file,
    parameters,
    onParameterChange: change,
    active: true,
    deviceCertificate: null,
    excludeFields,
  });
  return { parameters, placement };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.layout.mockResolvedValue({ cropBoxes: [page, page], emptyFields: [] });
});

it("keeps a moved stamp when the certificate step is left and reopened", async () => {
  const stampBox = { x: 40, y: 500, width: 150, height: 60 };
  // An empty field must not take over from the position already chosen.
  mocks.layout.mockResolvedValue({
    cropBoxes: [page, page],
    emptyFields: [{ name: "Buyer", pageIndex: 0, box }],
  });
  const { result } = renderHook(() =>
    usePlacement({ stampBox, pageNumber: 2 }),
  );
  await waitFor(() => expect(result.current.placement.placedPage).toBe(2));
  expect(result.current.parameters.stampBox).toEqual(stampBox);
  expect(result.current.parameters.fieldName).toBeUndefined();
  expect(mocks.setGuide).toHaveBeenLastCalledWith(
    expect.objectContaining({
      rect: { x: 40, y: 240, width: 150, height: 60 },
    }),
  );
});

it("scrolls a preview outside the workbench to the chosen page", async () => {
  const { result } = renderHook(() => usePlacement({}));
  await waitFor(() => expect(result.current.placement.placedPage).toBe(1));
  mocks.centrePagePoint.mockClear();
  act(() => result.current.placement.moveToPage(2));
  expect(mocks.centrePagePoint).toHaveBeenCalledWith(2, expect.anything());
});

it("never offers a claimed field whose name holds a line break", async () => {
  mocks.layout.mockResolvedValue({
    cropBoxes: [page],
    emptyFields: [
      { name: "Client\nSignature", pageIndex: 0, box },
      { name: "Client", pageIndex: 0, box },
    ],
  });
  const { result } = renderHook(() => usePlacement({}, ["Client\nSignature"]));
  await waitFor(() =>
    expect(result.current.placement.fields.map((f) => f.name)).toEqual([
      "Client",
    ]),
  );
});
