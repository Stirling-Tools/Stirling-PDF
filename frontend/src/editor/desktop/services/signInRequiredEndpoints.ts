import { invoke } from "@tauri-apps/api/core";

// The tools a signed-out user could not run before the bundled backend took them
// over, because they needed an external service. Keeping them behind sign-in keeps
// account sign-up where it was. A tool that already ran offline without an account
// stays off this list whatever library now does the work: PDF to Excel and CSV run
// on Office Convert and are deliberately free.
const SIGN_IN_REQUIRED_ENDPOINTS: ReadonlySet<string> = new Set([
  "file-to-pdf",
  "pdf-to-word",
  "pdf-to-presentation",
  "pdf-to-rtf",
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
  "ocr-pdf",
]);

let offlineLicense: Promise<boolean> | null = null;

/** Offline Keygen licence provisioned by the MSI; the signature is verified in Rust. */
function hasOfflineLicense(): Promise<boolean> {
  offlineLicense ??= (async () => {
    try {
      const license = await invoke<{ valid: boolean }>("get_desktop_license");
      return license?.valid === true;
    } catch {
      return false;
    }
  })();
  return offlineLicense;
}

/** Forgets the licence read once per page, so a story can provision another. */
export function resetOfflineLicenseForTests(): void {
  offlineLicense = null;
}

export async function requiresSignIn(endpointName: string): Promise<boolean> {
  if (!SIGN_IN_REQUIRED_ENDPOINTS.has(endpointName)) return false;
  return !(await hasOfflineLicense());
}
