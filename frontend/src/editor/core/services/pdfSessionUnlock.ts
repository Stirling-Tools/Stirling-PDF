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
import { loadPurview, purview, purviewEnabled } from "@editor/services/purview";

import type { StirlingFile } from "@editor/types/fileContext";
import type { OpenedRightsManagedPdf } from "@editor/services/rightsManagedPdf";
import { PdfErrorCode, PdfPermissionFlag } from "@embedpdf/models";
import { zipFileService } from "@editor/services/zipFileService";

import {
  hasPdfPermissionOverride,
  pdfAllows,
} from "@editor/services/pdfPermissions";
import { isDamagedPdfError } from "@editor/utils/pdfDamage";
import { looksEncryptedFromTrailer } from "@editor/utils/pdfEncryptionProbe";
import { readCipherProfile } from "@editor/utils/pdfCipherProfile";

const SUPPORTED_ENDPOINTS = new Set([
  "/api/v1/security/add-password",
  "/api/v1/security/remove-password",
  "/api/v1/general/rotate-pdf",
  "/api/v1/general/remove-pages",
  "/api/v1/general/rearrange-pages",
  "/api/v1/general/merge-pdfs",
  "/api/v1/general/split-pages",
  "/api/v1/general/split-pdf-by-sections",
  "/api/v1/general/split-by-size-or-count",
  "/api/v1/general/split-pdf-by-chapters",
  "/api/v1/general/split-for-poster-print",
  "/api/v1/misc/auto-split-pdf",
  "/api/v1/misc/compress-pdf",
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

const PASSWORD_ENDPOINTS = new Set([
  "/api/v1/security/add-password",
  "/api/v1/security/remove-password",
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
    (SUPPORTED_ENDPOINTS.has(endpoint) ||
      purview()?.EXTENDED_SESSION_OPERATIONS.has(endpoint) === true)
  );
}

function allowsOperation(
  access: PdfAccess | undefined,
  endpoint: string | undefined,
): boolean {
  const required = endpoint
    ? purview()?.EXTENDED_SESSION_OPERATIONS.get(endpoint)
    : undefined;
  return required
    ? required.every((flag) => pdfAllows(access, flag))
    : pdfAllows(access, operationPermission(endpoint));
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

/** Combined output copies one input's protection, so every protected input must share it. */
async function hasMixedProtection(files: readonly File[]): Promise<boolean> {
  if (files.length < 2) return false;
  const [first, ...rest] = files.map((file) => getPdfAccess(file));
  const settingsDiffer = rest.some(
    (access) =>
      !first ||
      !access ||
      access.permissions !== first.permissions ||
      access.encryptionRevision !== first.encryptionRevision ||
      access.password !== first.password ||
      Boolean(access.requiresOpeningPassword) !==
        Boolean(first.requiresOpeningPassword),
  );
  if (settingsDiffer) return true;
  if (!(await shareOpeningPassword(files))) return true;
  const [cipher, ...others] = await Promise.all(files.map(readCipherProfile));
  return !cipher || others.some((other) => other !== cipher);
}

async function shareOpeningPassword(files: readonly File[]): Promise<boolean> {
  const accesses = files.map((file) => getPdfAccess(file)!);
  if (!accesses[0].requiresOpeningPassword) return true;
  const known = new Set(
    accesses.flatMap((access) =>
      access.openingPassword === undefined ? [] : [access.openingPassword],
    ),
  );
  if (known.size !== 1) return false;
  const [openingPassword] = known;
  for (const [index, file] of files.entries()) {
    if (accesses[index].openingPassword !== undefined) continue;
    const opened = await inspectForPasswordTool(file, openingPassword);
    if (!opened || opened.ownerAuthenticated) return false;
  }
  return true;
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
  if (purviewEnabled()) {
    const module = await loadPurview();
    await module?.preflightRightsManaged(files, endpoint, combinesFiles);
  }
  const protectedFiles: StirlingFile[] = [];
  const changesProtection =
    endpoint !== undefined && PASSWORD_ENDPOINTS.has(endpoint);
  for (const file of files) {
    if (signal?.aborted) throw new axios.CanceledError("Operation cancelled");
    if (!isPdf(file)) continue;
    if (purview()?.getOpenedRightsManagedPdf(file)) continue;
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
  if (combinesFiles && protectedFiles.length > 0) {
    const module = purview();
    if (module && files.some((file) => module.getOpenedRightsManagedPdf(file)))
      throw module.rightsManagedWithPasswordError();
  }
  if (combinesFiles && (await hasMixedProtection(protectedFiles)))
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

function operationPermission(endpoint: string | undefined): PdfPermissionFlag {
  return endpoint === "/api/v1/misc/compress-pdf"
    ? PdfPermissionFlag.ModifyContents
    : endpoint?.includes("split")
      ? PdfPermissionFlag.CopyContents
      : PdfPermissionFlag.AssembleDocument;
}

/** Signed protected PDFs remain view-only until their edits can preserve signatures. */
export function assertPdfSessionEditable(access: PdfAccess | undefined): void {
  if (signedPdfEditsBlocked(access)) throw new SignedPdfEditsBlockedError();
  if (
    access?.rightsManaged &&
    !pdfAllows(access, PdfPermissionFlag.ModifyContents)
  )
    throw new Error(purview()?.rightsManagedEditNotAllowed());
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
  if (purviewEnabled()) {
    const module = await loadPurview();
    const opened = await module?.prepareRightsManagedFile(file, endpoint);
    if (opened) return opened;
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

/** Applies protect to every PDF a tool returned, opening result ZIPs to reach theirs. */
export async function protectEachPdf(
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

/** Restore protection before results reach downloads or storage, including every PDF in a ZIP; inputs with differing protection are unsupported. */
export async function protectUnlockedResults(
  outputs: File[],
  inputs: readonly File[],
  endpoint: string | undefined,
): Promise<File[]> {
  if (purviewEnabled()) {
    const module = await loadPurview();
    const kept = await module?.protectRightsManagedResults(outputs, inputs);
    if (kept) return kept;
  }
  if (
    endpoint === "/api/v1/security/remove-password" ||
    endpoint === "/api/v1/security/add-password"
  )
    return outputs;
  if (
    await hasMixedProtection(
      inputs.filter((file) => getPdfAccess(file)?.encrypted),
    )
  )
    throw new Error(
      i18n.t(
        "encryptedPdfUnlock.mixedProtection",
        "These PDFs have separate protection settings. Process them individually.",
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

export interface ReadOnlyInput {
  file: File;
  rightsManaged: OpenedRightsManagedPdf | null;
}

/** What a report tool should read: the opened copy of a Purview PDF, else the file itself. */
export async function prepareReadOnlyInput(
  file: File,
  endpoint: string,
): Promise<ReadOnlyInput> {
  if (!purviewEnabled()) return { file, rightsManaged: null };
  const module = await loadPurview();
  const rightsManaged = (await module?.openedRightsManagedInput(file)) ?? null;
  if (!module || !rightsManaged) return { file, rightsManaged: null };
  await module.assertRightsManagedRun(rightsManaged, endpoint);
  return { file: rightsManaged.plaintext, rightsManaged };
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
