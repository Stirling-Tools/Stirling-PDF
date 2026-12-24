import i18n from "i18next";
import { PdfPermissionFlag } from "@embedpdf/models";
import { getPdfAccess } from "@editor/services/pdfAccessService";
import { protectEachPdf } from "@editor/services/pdfSessionUnlock";
import {
  connectedAccounts,
  fetchRightsManagementStatus,
  getOpenedRightsManagedPdf,
  holdRightsManagedRunSource,
  isMicrosoftProtectedPdf,
  openWithOnlyConnectedAccount,
  protectLikeOriginal,
  rightsManagedRunSource,
  rightsManagementUnavailableMessage,
  type OpenedRightsManagedPdf,
} from "@editor/services/rightsManagedPdf";
import {
  assertRightsManagedRun,
  rightsManagedToolRule,
  rightsManagedWithPasswordError,
} from "@editor/services/rightsManagedTools";
import { isPdfFile } from "@editor/utils/fileUtils";

const {
  AssembleDocument: assemble,
  CopyContents: copy,
  ModifyAnnotations: annotate,
  ModifyContents: modify,
} = PdfPermissionFlag;

/** Tools that also accept password-protected PDFs while Purview protection is on. */
export const EXTENDED_SESSION_OPERATIONS: ReadonlyMap<
  string,
  readonly PdfPermissionFlag[]
> = new Map<string, readonly PdfPermissionFlag[]>([
  ["/api/v1/security/add-watermark", [modify]],
  ["/api/v1/misc/add-stamp", [modify]],
  ["/api/v1/misc/add-page-numbers", [modify]],
  ["/api/v1/general/scale-pages", [modify, annotate]],
  ["/api/v1/general/crop", [modify, annotate]],
  ["/api/v1/misc/replace-invert-pdf", [modify]],
  ["/api/v1/general/remove-image-pdf", [modify]],
  ["/api/v1/security/auto-redact", [modify]],
  ["/api/v1/misc/ocr-pdf", [modify]],
  ["/api/v1/misc/repair", [modify]],
  ["/api/v1/misc/update-metadata", [modify]],
  ["/api/v1/misc/flatten", [modify, annotate]],
  ["/api/v1/security/sanitize-pdf", [modify, annotate]],
  ["/api/v1/misc/unlock-pdf-forms", [modify, annotate]],
  ["/api/v1/general/booklet-imposition", [modify, assemble, annotate]],
  ["/api/v1/general/pdf-to-single-page", [modify, assemble, annotate]],
  ["/api/v1/general/multi-page-layout", [modify, assemble, annotate]],
  ["/api/v1/misc/remove-blanks", [assemble, copy]],
  ["/api/v1/misc/auto-rename", [copy]],
  ["/api/v1/misc/list-attachments", []],
  ["/api/v1/misc/extract-attachments", [copy]],
  ["/api/v1/misc/extract-single-attachment", [copy]],
  ["/api/v1/misc/add-attachments", [modify]],
  ["/api/v1/misc/batch-process-attachments", [modify]],
]);

async function unopenedRightsManagedMessage(): Promise<string> {
  const status = await fetchRightsManagementStatus();
  if (!status.available) return rightsManagementUnavailableMessage();
  if (connectedAccounts(status).length === 0)
    return i18n.t(
      "rightsManagedPdf.signInFirst",
      "Sign in with Microsoft in the viewer to open this Microsoft Purview protected PDF, then run the tool again.",
    );
  return i18n.t(
    "rightsManagedPdf.openFirst",
    "Open this Microsoft Purview protected PDF in the viewer first, then run the tool again.",
  );
}

/** The opened copy of a protected PDF, opening it when that needs no choice; null when unprotected. */
export async function openedRightsManagedInput(
  file: File,
): Promise<OpenedRightsManagedPdf | null> {
  const opened = getOpenedRightsManagedPdf(file);
  if (opened) return opened;
  if (!isPdfFile(file) || !(await isMicrosoftProtectedPdf(file))) return null;
  const openedNow = await openWithOnlyConnectedAccount(file);
  if (!openedNow) throw new Error(await unopenedRightsManagedMessage());
  return openedNow;
}

/** Plaintext of an opened protected PDF for a run its rights allow; null for any other file. */
export async function prepareRightsManagedFile(
  file: File,
  endpoint: string | undefined,
): Promise<File | null> {
  const opened = getOpenedRightsManagedPdf(file);
  if (!opened) return null;
  await assertRightsManagedRun(opened, endpoint);
  holdRightsManagedRunSource(file, opened);
  return opened.plaintext;
}

export async function preflightRightsManaged(
  files: readonly File[],
  endpoint: string | undefined,
  combinesFiles: boolean,
): Promise<void> {
  const protectedFiles: File[] = [];
  for (const file of files) {
    if (!isPdfFile(file)) continue;
    if (await isMicrosoftProtectedPdf(file)) protectedFiles.push(file);
  }
  if (protectedFiles.length === 0) return;
  const rule = rightsManagedToolRule(endpoint);
  if (!rule.supported) throw new Error(rule.reason);
  if (combinesFiles && protectedFiles.length > 1)
    throw new Error(
      i18n.t(
        "rightsManagedPdf.mixedProtection",
        "Process Microsoft Purview protected PDFs one at a time. Protected files: {{files}}.",
        { files: protectedFiles.map((file) => file.name).join(", ") },
      ),
    );
  for (const file of protectedFiles) {
    const opened = await openedRightsManagedInput(file);
    if (!opened) throw new Error(await unopenedRightsManagedMessage());
    await assertRightsManagedRun(opened, endpoint);
  }
}

function rightsManagedRestoreError(): Error {
  return new Error(
    i18n.t(
      "rightsManagedPdf.protectFailed",
      "Unable to re-apply Microsoft Purview protection. No unprotected result was saved.",
    ),
  );
}

async function protectRightsManagedOutput(
  output: File,
  source: OpenedRightsManagedPdf,
): Promise<File> {
  if (!isPdfFile(output)) throw rightsManagedRestoreError();
  try {
    return await protectLikeOriginal(source, output);
  } catch {
    throw rightsManagedRestoreError();
  }
}

/** Results re-protected like their Purview input; null when no input was one. */
export async function protectRightsManagedResults(
  outputs: File[],
  inputs: readonly File[],
): Promise<File[] | null> {
  const sources = inputs
    .map((file) => rightsManagedRunSource(file))
    .filter((opened): opened is OpenedRightsManagedPdf => Boolean(opened));
  if (sources.length === 0) return null;
  if (sources.length > 1) throw rightsManagedRestoreError();
  if (
    inputs.some(
      (file) => !rightsManagedRunSource(file) && getPdfAccess(file)?.encrypted,
    )
  )
    throw rightsManagedWithPasswordError();
  return protectEachPdf(
    outputs,
    (output) => protectRightsManagedOutput(output, sources[0]),
    rightsManagedRestoreError,
  );
}
