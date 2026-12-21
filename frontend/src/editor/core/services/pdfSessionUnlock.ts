import {
  ensureLocalPdfAccess,
  getPdfAccess,
  inspectLocalPdfAccess,
  pdfAccessLifetime,
  rememberPdfAccess,
  signedPdfEditPolicyOn,
  signedPdfEditsBlocked,
  type PdfAccess,
} from "@editor/services/pdfAccessService";
import { toolIOFor } from "@editor/types/toolIO";
import apiClient from "@editor/services/apiClient";
import axios, { type CancelToken } from "axios";
import i18n from "i18next";
import {
  connectedAccounts,
  fetchRightsManagementStatus,
  getOpenedRightsManagedPdf,
  openWithOnlyConnectedAccount,
  isMicrosoftProtectedPdf,
  protectLikeOriginal,
  type OpenedRightsManagedPdf,
} from "@editor/services/rightsManagedPdf";
import {
  assertRightsManagedRun,
  rightsManagedToolRule,
  rightsManagedWithPasswordError,
} from "@editor/services/rightsManagedTools";

import type { StirlingFile } from "@editor/types/fileContext";
import { PdfErrorCode, PdfPermissionFlag } from "@embedpdf/models";
import { zipFileService } from "@editor/services/zipFileService";

import {
  hasPdfPermissionOverride,
  pdfAllows,
} from "@editor/services/pdfPermissions";
import { isDamagedPdfError } from "@editor/utils/pdfDamage";
import { looksEncryptedFromTrailer } from "@editor/utils/pdfEncryptionProbe";

const PASSWORD_ENDPOINTS = new Set([
  "/api/v1/security/add-password",
  "/api/v1/security/remove-password",
]);

const {
  AssembleDocument: assemble,
  CopyContents: copy,
  ModifyAnnotations: annotate,
  ModifyContents: modify,
} = PdfPermissionFlag;

const SESSION_OPERATIONS = new Map<string, readonly PdfPermissionFlag[]>([
  ["/api/v1/general/rotate-pdf", [assemble]],
  ["/api/v1/general/remove-pages", [assemble]],
  ["/api/v1/general/rearrange-pages", [assemble]],
  ["/api/v1/general/merge-pdfs", [assemble]],
  ["/api/v1/general/split-pages", [copy]],
  ["/api/v1/general/split-pdf-by-sections", [copy]],
  ["/api/v1/general/split-by-size-or-count", [copy]],
  ["/api/v1/general/split-pdf-by-chapters", [copy]],
  ["/api/v1/general/split-for-poster-print", [copy]],
  ["/api/v1/misc/auto-split-pdf", [copy]],
  ["/api/v1/misc/compress-pdf", [modify]],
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

async function requestWorkingPdf(
  endpoint: string,
  form: FormData,
  message: string,
  cancelToken?: CancelToken,
  signal?: AbortSignal,
): Promise<Blob> {
  try {
    const response = await apiClient.post<Blob>(endpoint, form, {
      responseType: "blob",
      suppressErrorToast: true,
      cancelToken,
      signal,
    });
    return response.data;
  } catch (error) {
    // Axios errors carry the password-bearing request form into tool logs and failure history.
    const sanitized = axios.isCancel(error)
      ? new axios.CanceledError("Operation cancelled")
      : new Error(message);
    throw sanitized;
  }
}

const SIGNATURE_ENDPOINTS = new Set([
  "/api/v1/security/cert-sign",
  "/api/v1/security/timestamp-pdf",
  "/api/v1/security/remove-cert-sign",
]);

/** An endpoint missing from TOOL_IO counts as a rewrite, so it is refused on signed PDFs until it declares its output. */
function rewritesPdf(
  endpoint: string | undefined,
  editsInBrowser: boolean,
): boolean {
  if (!endpoint) return editsInBrowser;
  if (SIGNATURE_ENDPOINTS.has(endpoint)) return false;
  const produces = toolIOFor(endpoint)?.produces;
  return (
    produces === undefined || produces === "PDF" || produces === "PDF_ENCRYPTED"
  );
}

export function signedPdfEditsBlockedMessage(): string {
  return i18n.t(
    "signedPdf.editsBlocked",
    "This PDF is digitally signed, and changes to signed PDFs are turned off. You can still view or print it, convert it to another format, or sign it again.",
  );
}

export class SignedPdfEditsBlockedError extends Error {
  constructor() {
    super(signedPdfEditsBlockedMessage());
  }
}

/** `editsInBrowser` marks a tool with no endpoint that rewrites the PDF itself. */
export function signedPdfEditRefused(
  access: PdfAccess | undefined,
  endpoint: string | undefined,
  editsInBrowser = false,
): boolean {
  return signedPdfEditsBlocked(access) && rewritesPdf(endpoint, editsInBrowser);
}

function assertSignedPdfEditable(
  access: PdfAccess | undefined,
  endpoint: string | undefined,
  editsInBrowser = false,
): void {
  if (signedPdfEditRefused(access, endpoint, editsInBrowser))
    throw new SignedPdfEditsBlockedError();
}

const signedCheckApplies = (
  endpoint: string | undefined,
  editsInBrowser: boolean,
) => signedPdfEditPolicyOn() && rewritesPdf(endpoint, editsInBrowser);

const isPdf = (file: File) =>
  file.type === "application/pdf" || /\.pdf$/i.test(file.name);

/**
 * Access for the signed-PDF check on a file not read yet. Password tools read it without remembering
 * the result, so their own encryption handling is unchanged; a file that needs an opening password
 * cannot be read here, and Remove Password checks it again with the password the user enters.
 */
async function accessForSignedCheck(
  file: File,
  endpoint: string | undefined,
  signal?: AbortSignal,
): Promise<PdfAccess | undefined> {
  const known = getPdfAccess(file);
  if (known) return known;
  if (endpoint && PASSWORD_ENDPOINTS.has(endpoint))
    return inspectForPasswordTool(file, "", signal);
  return ensureAccessUnlessDamaged(file, signal);
}

/** Only a wrong password or unparseable bytes leave the file unread; any other failure refuses the run. */
async function inspectForPasswordTool(
  file: File,
  password: string,
  signal?: AbortSignal,
): Promise<PdfAccess | undefined> {
  try {
    return await inspectLocalPdfAccess(file, password, signal);
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === PdfErrorCode.Password)
      return undefined;
    if (isDamagedPdfError(error)) return undefined;
    throw error;
  }
}

/** Reads every PDF not read yet, then refuses the run if any is signed and the tool would rewrite it. */
export async function assertSignedPdfsEditable(
  files: readonly File[],
  endpoint: string | undefined,
  editsInBrowser: boolean,
  signal?: AbortSignal,
): Promise<void> {
  if (!signedCheckApplies(endpoint, editsInBrowser)) return;
  for (const file of files)
    if (isPdf(file))
      assertSignedPdfEditable(
        await accessForSignedCheck(file, endpoint, signal),
        endpoint,
        editsInBrowser,
      );
}

/** These interactive operations restore protection before exposing or persisting any result. */
export function supportsSessionUnlock(endpoint: string | undefined): boolean {
  return (
    endpoint !== undefined &&
    (SESSION_OPERATIONS.has(endpoint) || PASSWORD_ENDPOINTS.has(endpoint))
  );
}

function allowsOperation(
  access: PdfAccess | undefined,
  endpoint: string | undefined,
): boolean {
  const required = (endpoint && SESSION_OPERATIONS.get(endpoint)) || [modify];
  return required.every((flag) => pdfAllows(access, flag));
}

/**
 * PDFium rejects some damaged files the server can still recover, so unparseable
 * bytes with no encryption hint are passed through unchanged. Access is not
 * recorded for them: nothing has proved them unencrypted.
 */
async function ensureAccessUnlessDamaged(
  file: File,
  signal?: AbortSignal,
): Promise<PdfAccess | undefined> {
  try {
    return await ensureLocalPdfAccess(file, signal);
  } catch (error) {
    if (isDamagedPdfError(error) && !(await looksEncryptedFromTrailer(file)))
      return undefined;
    throw error;
  }
}

async function unopenedRightsManagedMessage(): Promise<string> {
  const status = await fetchRightsManagementStatus();
  if (!status.available)
    return i18n.t(
      "rightsManagedPdf.unavailable",
      "This server cannot open Microsoft Purview protected PDFs. Ask your administrator to turn it on, or open the file in a Microsoft 365 app.",
    );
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

export async function openedRightsManagedInput(
  file: File,
): Promise<OpenedRightsManagedPdf | null> {
  const opened = getOpenedRightsManagedPdf(file);
  if (opened) return opened;
  if (!isPdf(file) || !(await isMicrosoftProtectedPdf(file))) return null;
  const openedNow = await openWithOnlyConnectedAccount(file);
  if (!openedNow) throw new Error(await unopenedRightsManagedMessage());
  return openedNow;
}

export interface ReadOnlyInput {
  file: File;
  rightsManaged: OpenedRightsManagedPdf | null;
}

export async function prepareReadOnlyInput(
  file: File,
  endpoint: string,
): Promise<ReadOnlyInput> {
  const rightsManaged = await openedRightsManagedInput(file);
  if (!rightsManaged) return { file, rightsManaged };
  await assertRightsManagedRun(rightsManaged, endpoint);
  return { file: rightsManaged.plaintext, rightsManaged };
}

async function preflightRightsManaged(
  files: readonly StirlingFile[],
  endpoint: string | undefined,
  combinesFiles: boolean,
): Promise<void> {
  const protectedFiles: StirlingFile[] = [];
  for (const file of files) {
    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) continue;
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

/** Checks the whole selection before processing; encryption hints request authentication but never grant access. */
export async function preflightPdfOperation(
  files: readonly StirlingFile[],
  endpoint: string | undefined,
  combinesFiles: boolean,
  requestOwner: (file: StirlingFile) => Promise<boolean>,
  signal?: AbortSignal,
  isKnownEncrypted: (file: StirlingFile) => boolean = () => false,
  editsInBrowser = false,
): Promise<boolean> {
  await preflightRightsManaged(files, endpoint, combinesFiles);
  const protectedFiles: StirlingFile[] = [];
  const changesProtection =
    endpoint !== undefined && PASSWORD_ENDPOINTS.has(endpoint);
  for (const file of files) {
    if (signal?.aborted) throw new axios.CanceledError("Operation cancelled");
    if (!isPdf(file)) continue;
    if (getOpenedRightsManagedPdf(file)) continue;
    // Password endpoints validate the requested change themselves; unknown roles need no preflight upload.
    const access = changesProtection
      ? getPdfAccess(file)
      : await ensureAccessUnlessDamaged(file, signal);
    if (signedCheckApplies(endpoint, editsInBrowser))
      assertSignedPdfEditable(
        access ?? (await accessForSignedCheck(file, endpoint, signal)),
        endpoint,
        editsInBrowser,
      );
    const encrypted =
      access?.encrypted ??
      (endpoint === "/api/v1/security/add-password" && isKnownEncrypted(file));
    if (!encrypted) continue;
    if (!supportsSessionUnlock(endpoint))
      throw new Error(
        i18n.t(
          "encryptedPdfUnlock.unsupportedTool",
          "This tool cannot yet preserve this PDF's protection.",
        ),
      );
    if (access?.signed)
      throw new Error(
        i18n.t(
          "encryptedPdfUnlock.signedReadOnly",
          "This signed PDF can be viewed, but cannot be edited here.",
        ),
      );
    protectedFiles.push(file);
  }
  if (
    combinesFiles &&
    protectedFiles.length > 0 &&
    files.some((file) => getOpenedRightsManagedPdf(file))
  )
    throw rightsManagedWithPasswordError();
  if (combinesFiles && protectedFiles.length > 1)
    throw new Error(
      i18n.t(
        "encryptedPdfUnlock.mixedProtection",
        "These PDFs have separate protection settings. Process them individually.",
      ),
    );
  for (const file of protectedFiles) {
    if (signal?.aborted) throw new axios.CanceledError("Operation cancelled");
    if (endpoint === "/api/v1/security/remove-password") continue;
    const access = getPdfAccess(file);
    const needsOwner = endpoint?.includes("password")
      ? !hasPdfPermissionOverride(access)
      : !allowsOperation(access, endpoint);
    if (needsOwner && !(await requestOwner(file))) return false;
  }
  if (signal?.aborted) throw new axios.CanceledError("Operation cancelled");
  return true;
}

/** Signed protected PDFs remain view-only until their edits can preserve signatures. */
export function assertPdfSessionEditable(access: PdfAccess | undefined): void {
  if (signedPdfEditsBlocked(access)) throw new SignedPdfEditsBlockedError();
  if (
    access?.rightsManaged &&
    !pdfAllows(access, PdfPermissionFlag.ModifyContents)
  )
    throw new Error(
      i18n.t(
        "rightsManagedPdf.editNotAllowed",
        "Your permissions on this protected PDF do not allow changes.",
      ),
    );
  if (access?.encrypted && access.signed)
    throw new Error(
      i18n.t(
        "encryptedPdfUnlock.signedReadOnly",
        "This PDF has digital signatures. Session unlocking supports viewing it, but processing signed PDFs is not supported yet.",
      ),
    );
  if (access?.encrypted && !pdfAllows(access, PdfPermissionFlag.ModifyContents))
    throw new Error(
      i18n.t(
        "encryptedPdfUnlock.restrictedOperation",
        "This action requires the permissions password.",
      ),
    );
}

/**
 * Decrypted bytes belong only to this operation, never FileContext or persistence.
 * Navigation cancels fresh permission reads; preparation stops on explicit cancellation or source closure.
 */
export async function prepareUnlockedFile(
  file: File,
  endpoint: string | undefined,
  inspectionSignal?: AbortSignal,
  cancelToken?: CancelToken,
): Promise<File> {
  const rightsManaged = getOpenedRightsManagedPdf(file);
  if (rightsManaged) {
    await assertRightsManagedRun(rightsManaged, endpoint);
    return rightsManaged.plaintext;
  }
  if ((endpoint && PASSWORD_ENDPOINTS.has(endpoint)) || !isPdf(file))
    return file;
  const access =
    getPdfAccess(file) ??
    (await ensureAccessUnlessDamaged(file, inspectionSignal));
  assertSignedPdfEditable(access, endpoint);
  if (!access?.encrypted) return file;
  if (!supportsSessionUnlock(endpoint))
    throw new Error(
      i18n.t(
        "encryptedPdfUnlock.unsupportedTool",
        "This tool cannot yet preserve this document's protection.",
      ),
    );
  if (access.signed)
    throw new Error(
      i18n.t(
        "encryptedPdfUnlock.signedReadOnly",
        "This PDF has digital signatures. Session unlocking supports viewing it, but processing signed PDFs is not supported yet.",
      ),
    );
  if (!allowsOperation(access, endpoint))
    throw new Error(
      i18n.t(
        "encryptedPdfUnlock.restrictedOperation",
        "This action requires the permissions password.",
      ),
    );
  const form = new FormData();
  form.append("fileInput", file);
  form.append("password", access.password);
  form.append("endpoint", endpoint!);
  const bytes = await requestWorkingPdf(
    "/api/v1/security/prepare-pdf-session",
    form,
    i18n.t(
      "encryptedPdfUnlock.prepareFailed",
      "Unable to prepare this protected PDF for processing.",
    ),
    cancelToken,
    pdfAccessLifetime(file),
  );
  return new File([bytes], file.name, { type: "application/pdf" });
}

function protectionRestoreError(): Error {
  return new Error(
    i18n.t(
      "encryptedPdfUnlock.restoreFailed",
      "Unable to preserve PDF protection. No unprotected result was saved.",
    ),
  );
}

function rightsManagedRestoreError(): Error {
  return new Error(
    i18n.t(
      "rightsManagedPdf.protectFailed",
      "Unable to re-apply Microsoft Purview protection. No unprotected result was saved.",
    ),
  );
}

async function protectEachPdf(
  outputs: File[],
  protect: (output: File) => Promise<File>,
  failure: () => Error,
): Promise<File[]> {
  const protectedFiles: File[] = [];
  for (const output of outputs) {
    if (await zipFileService.isZipResponse(output)) {
      const extracted = await zipFileService.extractAllFiles(output);
      if (
        !extracted.success ||
        extracted.errors.length > 0 ||
        extracted.extractedCount !== extracted.totalFiles ||
        extracted.extractedFiles.length === 0
      )
        throw failure();
      const protectedEntries: File[] = [];
      for (const entry of extracted.extractedFiles) {
        protectedEntries.push(await protect(entry));
      }
      const { zipFile } = await zipFileService.createZipFromFiles(
        protectedEntries,
        output.name,
      );
      protectedFiles.push(zipFile);
    } else {
      protectedFiles.push(await protect(output));
    }
  }
  return protectedFiles;
}

async function protectRightsManagedOutput(
  output: File,
  source: OpenedRightsManagedPdf,
): Promise<File> {
  if (
    output.type !== "application/pdf" &&
    !output.name.toLowerCase().endsWith(".pdf")
  )
    throw rightsManagedRestoreError();
  try {
    return await protectLikeOriginal(source, output);
  } catch {
    throw rightsManagedRestoreError();
  }
}

async function protectPdfOutput(
  output: File,
  source: File,
  access: PdfAccess,
): Promise<File> {
  if (
    output.type !== "application/pdf" &&
    !output.name.toLowerCase().endsWith(".pdf")
  )
    throw protectionRestoreError();
  const form = new FormData();
  form.append("fileInput", output);
  form.append("sourceFile", source);
  form.append("password", access.password);
  const bytes = await requestWorkingPdf(
    "/api/v1/security/restore-pdf-protection",
    form,
    protectionRestoreError().message,
  );
  const file = new File([bytes], output.name, { type: "application/pdf" });
  rememberPdfAccess(file, access);
  return file;
}

/** Restore protection before results reach downloads or storage, including every PDF in a ZIP; mixed protected inputs are unsupported. */
export async function protectUnlockedResults(
  outputs: File[],
  inputs: readonly File[],
  endpoint: string | undefined,
): Promise<File[]> {
  const rightsSources = inputs
    .map((file) => getOpenedRightsManagedPdf(file))
    .filter((opened): opened is OpenedRightsManagedPdf => Boolean(opened));
  if (rightsSources.length > 1) throw rightsManagedRestoreError();
  if (
    rightsSources.length === 1 &&
    inputs.some(
      (file) =>
        !getOpenedRightsManagedPdf(file) && getPdfAccess(file)?.encrypted,
    )
  )
    throw rightsManagedWithPasswordError();
  if (rightsSources.length === 1)
    return protectEachPdf(
      outputs,
      (output) => protectRightsManagedOutput(output, rightsSources[0]),
      rightsManagedRestoreError,
    );
  if (
    endpoint === "/api/v1/security/remove-password" ||
    endpoint === "/api/v1/security/add-password"
  )
    return outputs;
  if (inputs.filter((file) => getPdfAccess(file)?.encrypted).length > 1)
    throw new Error(
      i18n.t(
        "encryptedPdfUnlock.mixedProtection",
        "Combining multiple protected documents requires choosing an output protection policy. Process them separately for now.",
      ),
    );
  const source = inputs.find((file) => getPdfAccess(file)?.encrypted);
  if (!source) return outputs;
  const access = getPdfAccess(source)!;
  return protectEachPdf(
    outputs,
    (output) => protectPdfOutput(output, source, access),
    protectionRestoreError,
  );
}

/** Session credentials authenticate the source without selecting which passwords to remove. */
export async function changePdfSecurity(
  file: File,
  form: FormData,
  endpoint: string,
  cancelToken?: CancelToken,
): Promise<Blob> {
  const settingProtection = endpoint === "/api/v1/security/add-password";
  const access = getPdfAccess(file);
  if (signedCheckApplies(endpoint, false))
    assertSignedPdfEditable(
      access ??
        (await inspectForPasswordTool(
          file,
          String(form.get("password") ?? ""),
        )),
      endpoint,
    );
  if (settingProtection) {
    if (access?.encrypted && !hasPdfPermissionOverride(access))
      throw new Error(
        i18n.t(
          "encryptedPdfUnlock.ownerRequired",
          "Enter the permissions password to allow restricted actions.",
        ),
      );
    form.set("sourcePassword", access?.password ?? "");
    if (!form.has("keyLength")) {
      form.set("preserveExisting", "true");
      form.delete("password");
      if (access?.openingPassword !== undefined)
        form.set("password", access.openingPassword);
    }
  } else {
    if (
      form.get("ownerPassword") &&
      !form.get("password") &&
      access?.requiresOpeningPassword &&
      access.openingPassword === undefined
    ) {
      throw new Error(
        i18n.t(
          "removePassword.openWithReaderFirst",
          "Reopen this PDF using its opening password before removing only the permissions password.",
        ),
      );
    }
    form.set(
      "sourcePassword",
      access?.password || String(form.get("password") ?? ""),
    );
    if (access?.openingPassword !== undefined)
      form.set("retainedOpeningPassword", access.openingPassword);
  }
  return requestWorkingPdf(
    endpoint,
    form,
    i18n.t(
      "encryptedPdfUnlock.securityChangeFailed",
      "Unable to change protection. Check the permissions password and the new security settings.",
    ),
    cancelToken,
    pdfAccessLifetime(file),
  );
}
