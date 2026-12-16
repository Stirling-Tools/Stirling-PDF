import type { CertificateSubmitData } from "@editor/components/tools/certSign/modals/CertificateConfigModal";
import type { SignRequestDetail } from "@editor/types/signingSession";
import type { SignatureAPI } from "@editor/components/viewer/viewerTypes";
import type { PlacedSignature } from "@editor/contexts/SignatureContext";

/** A visible mark for a request, positioned as fractions of the page from its top-left corner. */
export interface WetMark {
  type: "canvas" | "image" | "text";
  data: string;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Form for submitting a participant's signature. Null when an uploaded certificate is
 * missing a file its format needs.
 */
export function buildSignRequestFormData(
  certData: CertificateSubmitData,
  request: SignRequestDetail,
  marks: WetMark[],
  reason?: string,
  location?: string,
): FormData | null {
  const formData = new FormData();

  if (certData.certType === "UPLOAD") {
    const {
      uploadFormat,
      p12File,
      privateKeyFile,
      certFile,
      jksFile,
      password,
    } = certData;
    formData.append("certType", uploadFormat);
    switch (uploadFormat) {
      case "PKCS12":
      case "PFX":
        if (!p12File) return null;
        formData.append("p12File", p12File);
        break;
      case "PEM":
        if (!privateKeyFile || !certFile) return null;
        formData.append("privateKeyFile", privateKeyFile);
        formData.append("certFile", certFile);
        break;
      case "JKS":
        if (!jksFile) return null;
        formData.append("jksFile", jksFile);
        break;
    }
    if (password) formData.append("password", password);
  } else {
    formData.append("certType", certData.certType);
  }

  // The owner sets how the certificate signature looks; the participant may give their own reason and location.
  if (request.showSignature !== undefined) {
    formData.append("showSignature", request.showSignature.toString());
  }
  if (request.pageNumber !== undefined && request.pageNumber !== null) {
    formData.append("pageNumber", request.pageNumber.toString());
  }
  const ownReason = reason?.trim() ? reason : request.reason;
  if (ownReason) formData.append("reason", ownReason);
  const ownLocation = location?.trim() ? location : request.location;
  if (ownLocation) formData.append("location", ownLocation);
  if (request.showLogo !== undefined) {
    formData.append("showLogo", request.showLogo.toString());
  }

  if (marks.length > 0) {
    formData.append("wetSignaturesData", JSON.stringify(marks));
  }
  return formData;
}

interface StampRect {
  origin: { x: number; y: number };
  size: { width: number; height: number };
}

/**
 * The signature stamps placed in the viewer, as request marks. Rects are in unrotated page
 * points from the top-left, so on a page with its own rotation the mark lands turned with it.
 */
export async function readWetMarks(
  api: SignatureAPI | null,
  placed: PlacedSignature[],
  imageFor: (id: string) => string | undefined,
): Promise<WetMark[]> {
  if (!api) return [];
  const marks: WetMark[] = [];
  for (const pageIndex of new Set(placed.map((entry) => entry.pageIndex))) {
    const page = api.getPageSize?.(pageIndex);
    if (!page) continue;
    const annotations = (await api.getPageAnnotations(pageIndex)) as Array<{
      id?: string;
      rect?: StampRect;
    }>;
    for (const entry of placed.filter((p) => p.pageIndex === pageIndex)) {
      const rect = annotations.find((a) => a.id === entry.id)?.rect;
      const data = imageFor(entry.id) ?? entry.imageSrc;
      if (!rect || !data) continue;
      marks.push({
        type: "image",
        data,
        page: pageIndex,
        x: rect.origin.x / page.width,
        y: rect.origin.y / page.height,
        width: rect.size.width / page.width,
        height: rect.size.height / page.height,
      });
    }
  }
  return marks;
}
