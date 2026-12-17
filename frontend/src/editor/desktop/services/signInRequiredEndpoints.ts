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

/**
 * Whether a signed-out desktop user (local mode) must sign in before running this
 * endpoint, even though the bundled backend can run it.
 */
export function requiresSignIn(endpointName: string): boolean {
  return SIGN_IN_REQUIRED_ENDPOINTS.has(endpointName);
}
