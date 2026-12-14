import { invoke, isTauri } from "@tauri-apps/api/core";

const SIGN_IN_REQUIRED_ENDPOINTS: ReadonlySet<string> = new Set([
  "file-to-pdf",
  "pdf-to-word",
  "pdf-to-presentation",
  "pdf-to-rtf",
  "pdf-to-xlsx",
  "pdf-to-html",
  "pdf-to-xml",
  "pdf-to-epub",
  "pdf-to-pdfa",
  "html-to-pdf",
  "url-to-pdf",
  "markdown-to-pdf",
  "eml-to-pdf",
  "ebook-to-pdf",
  "extract-image-scans",
  "repair",
  "scanner-effect",
  "replace-invert-pdf",
]);

let offlineLicense: Promise<boolean> | null = null;

/** Offline Keygen licence provisioned by the MSI; the signature is verified in Rust. */
function hasOfflineLicense(): Promise<boolean> {
  offlineLicense ??= (async () => {
    if (!isTauri()) return false;
    try {
      const license = await invoke<{ valid: boolean }>("get_desktop_license");
      return license?.valid === true;
    } catch {
      return false;
    }
  })();
  return offlineLicense;
}

export async function requiresSignIn(endpointName: string): Promise<boolean> {
  if (!SIGN_IN_REQUIRED_ENDPOINTS.has(endpointName)) return false;
  return !(await hasOfflineLicense());
}
