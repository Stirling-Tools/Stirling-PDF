// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { expect, it, vi } from "vitest";
import { SignatureFileList } from "@editor/components/tools/validateSignature/SignatureFileList";
import type {
  SignatureValidationReportEntry,
  SignatureValidationSignature,
} from "@editor/types/validateSignature";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (_key: string, fallback: string, options?: { count?: number }) =>
      fallback.replace("{{count}}", String(options?.count)),
  }),
}));

const signature = (id: string, valid = true) =>
  ({
    id,
    signerName: `Signer ${id}`,
    valid,
    chainValid: true,
    trustValid: true,
    notExpired: true,
    certificationViolations: [],
  }) as unknown as SignatureValidationSignature;

const entry = (
  fileName: string,
  signatures: SignatureValidationSignature[],
  error: string | null = null,
) =>
  ({
    fileId: fileName,
    fileName,
    signatures,
    error,
  }) as SignatureValidationReportEntry;

const show = (results: SignatureValidationReportEntry[]) =>
  render(
    <MantineProvider>
      <SignatureFileList results={results} />
    </MantineProvider>,
  );

it("puts files with problems first and open, and folds valid ones", () => {
  show([
    entry("good.pdf", [signature("a")]),
    entry("bad.pdf", [signature("b"), signature("c", false)]),
  ]);

  const [bad, good] = screen.getAllByRole("button");
  expect(bad).toHaveTextContent("bad.pdf");
  expect(bad).toHaveAttribute("aria-expanded", "true");
  expect(good).toHaveAttribute("aria-expanded", "false");
});

it("sums a file up only while it is folded", () => {
  show([
    entry("good.pdf", [signature("a")]),
    entry("bad.pdf", [signature("b", false)]),
  ]);

  const [bad, good] = screen.getAllByRole("button");
  expect(good).toHaveTextContent("All valid");
  expect(bad).not.toHaveTextContent("1 invalid");
  fireEvent.click(bad);
  expect(bad).toHaveTextContent("1 invalid");
  fireEvent.click(good);
  expect(good).not.toHaveTextContent("All valid");
});

it("does not fold a single file, or one with nothing to list", () => {
  const { unmount } = show([entry("only.pdf", [signature("a")])]);
  expect(screen.queryByRole("button")).toBeNull();
  screen.getByText("Signer a");
  unmount();

  show([entry("draft.pdf", []), entry("broken.pdf", [], "Not a PDF")]);
  expect(screen.queryByRole("button")).toBeNull();
  screen.getByText("No signatures");
  screen.getByText("Couldn't check");
});
