// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { expect, test, vi } from "vitest";
const state = vi.hoisted(() => ({
  localOnly: true,
  offlineLicensed: false,
  status: {} as Record<string, boolean>,
}));
vi.mock("@editor/hooks/useLocalProcessingOnly", () => ({
  useLocalProcessingOnly: () => state.localOnly,
}));
vi.mock("@editor/hooks/useOfflineLicensed", () => ({
  useOfflineLicensed: () => state.offlineLicensed,
}));
vi.mock("@editor/hooks/useEndpointConfig", () => ({
  useMultipleEndpointsEnabled: () => ({ endpointStatus: state.status }),
}));
vi.mock("@editor-core/data/useTranslatedToolRegistry", () => {
  const tools = {
    merge: { name: "Merge", endpoints: ["merge-pdfs"] },
    automate: { name: "Automate", endpoints: ["automate"] },
    ocr: { name: "OCR", endpoints: ["ocr-pdf"] },
    convert: { name: "Convert", endpoints: ["pdf-to-img", "pdf-to-word"] },
  };
  const catalog = {
    allTools: tools,
    regularTools: tools,
    superTools: {},
    linkTools: {},
  };
  return { useTranslatedToolCatalog: () => catalog };
});
import { useTranslatedToolCatalog } from "@editor/data/useTranslatedToolRegistry";
import { filterToolRegistryByQuery } from "@editor/utils/toolSearch";

test("catalogue and search hide unavailable tools but keep conversions with a local format", () => {
  state.localOnly = true;
  state.status = {};
  const { result, rerender } = renderHook(useTranslatedToolCatalog);
  expect(filterToolRegistryByQuery(result.current.regularTools, "")).toEqual(
    [],
  );
  state.status = {
    "merge-pdfs": true,
    "ocr-pdf": false,
    "pdf-to-img": true,
    "pdf-to-word": false,
  };
  rerender();
  expect(
    filterToolRegistryByQuery(result.current.regularTools, "").map(
      ({ item }) => item[0],
    ),
  ).toEqual(["merge", "convert"]);
  expect(
    filterToolRegistryByQuery(result.current.regularTools, "OCR").map(
      ({ item }) => item[0],
    ),
  ).not.toContain("ocr");
  state.localOnly = false;
  rerender();
  expect(
    filterToolRegistryByQuery(result.current.regularTools, "OCR").map(
      ({ item }) => item[0],
    ),
  ).toContain("ocr");
});

test("an offline licence hides Automate and leaves the other tools alone", () => {
  state.localOnly = false;
  state.offlineLicensed = true;
  state.status = {};
  const { result } = renderHook(useTranslatedToolCatalog);
  expect(
    filterToolRegistryByQuery(result.current.regularTools, "").map(
      ({ item }) => item[0],
    ),
  ).toEqual(["merge", "ocr", "convert"]);
  state.offlineLicensed = false;
});
