// @vitest-environment jsdom
/**
 * The desktop app reads an endpoint name missing from the backend's availability map as "not
 * supported on this device": the tool disappears when documents must stay local, and goes to the
 * cloud otherwise. The map is EndpointConfiguration.java's, so every name the editor asks about
 * has to be registered there.
 */
import fs from "fs";
import path from "path";
import { act, renderHook } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { EXTENSION_TO_ENDPOINT } from "@editor/constants/convertConstants";
import { useTranslatedToolCatalog } from "@editor/data/useTranslatedToolRegistry";
import { useRedactParameters } from "@editor/hooks/tools/redact/useRedactParameters";
import { useReplaceColorParameters } from "@editor/hooks/tools/replaceColor/useReplaceColorParameters";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
    i18n: { changeLanguage: vi.fn(), language: "en-US" },
  }),
  Trans: ({ children }: { children?: unknown }) => children,
}));

const CORE = path.resolve(__dirname, "..");
const ENDPOINT_CONFIGURATION = path.resolve(
  CORE,
  "../../../../app/common/src/main/java/stirling/software/SPDF/config/EndpointConfiguration.java",
);

const NOT_REPORTED = new Set([
  // The AI engine's, which the bundled backend never runs
  "classify-and-label",
  // Stamp tools run in the browser and never check it
  "add-signature",
  // Client-side tools with nothing to check
  "",
]);

const reported = new Set(
  [
    ...fs
      .readFileSync(ENDPOINT_CONFIGURATION, "utf8")
      .matchAll(/addEndpointToGroup\(\s*"[^"]+",\s*"([^"]+)"\s*\)/g),
  ].map((match) => match[1]),
).add("remove-blanks"); // Registered through a constant

const unreported = (names: Iterable<string>) =>
  [...new Set(names)].filter(
    (name) => !reported.has(name) && !NOT_REPORTED.has(name),
  );

/** The names tools give `useBaseParameters`, which decide whether their Run button works. */
function parameterEndpointNames(): string[] {
  return ["hooks/tools", "components/tools"].flatMap((root) =>
    fs
      .readdirSync(path.join(CORE, root), { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith("Parameters.ts"))
      .flatMap((file) =>
        [
          ...fs
            .readFileSync(path.join(CORE, root, file), "utf8")
            .matchAll(/\bendpointName:\s*"([^"]*)"/g),
        ].map((match) => match[1]),
      ),
  );
}

test("the backend reports every endpoint in the tool registry", () => {
  const { result } = renderHook(() => useTranslatedToolCatalog());
  const names = Object.values(result.current.allTools).flatMap(
    (tool) => tool.endpoints ?? [],
  );
  expect(names.length).toBeGreaterThan(50);
  expect(unreported(names)).toEqual([]);
});

test("the backend reports every conversion", () => {
  expect(
    unreported(
      Object.values(EXTENSION_TO_ENDPOINT).flatMap((to) => Object.values(to)),
    ),
  ).toEqual([]);
});

test("the backend reports every endpoint a Run button checks", () => {
  const names = parameterEndpointNames();
  expect(names.length).toBeGreaterThan(30);
  expect(unreported(names)).toEqual([]);
});

test("automatic redaction checks a name the backend reports", () => {
  const { result } = renderHook(() => useRedactParameters());
  act(() => result.current.updateParameter("mode", "automatic"));
  expect(result.current.getEndpointName()).toBe("auto-redact");
});

test("only CMYK conversion checks the Ghostscript endpoint", () => {
  const { result } = renderHook(() => useReplaceColorParameters());
  expect(result.current.getEndpointName()).toBe("replace-invert-pdf");
  act(() =>
    result.current.updateParameter(
      "replaceAndInvertOption",
      "COLOR_SPACE_CONVERSION",
    ),
  );
  expect(result.current.getEndpointName()).toBe("replace-invert-cmyk");
  expect(reported.has("replace-invert-cmyk")).toBe(true);
});
