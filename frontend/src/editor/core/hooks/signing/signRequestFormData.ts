import {
  defaultParameters,
  type CertSignParameters,
} from "@editor/hooks/tools/certSign/useCertSignParameters";
import type { SignRequestDetail } from "@editor/types/signingSession";
import {
  certSignFiles,
  withSignatureAppearance,
  withStampLanguage,
} from "@editor/hooks/tools/certSign/useCertSignOperation";
import {
  objectToFormData,
  type ToolApiParams,
} from "@editor/hooks/tools/shared/toolApiMapping";
import type { SignaturePreview } from "@editor/components/viewer/viewerTypes";
import type { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";

type CertSignApiParams = ToolApiParams["/api/v1/security/cert-sign"];

// A signing request names the server-kept account certificate USER_CERT, which cert-sign lacks.
const certTypeOf = (parameters: CertSignParameters) => {
  if (parameters.signMode === "PERSONAL") return "USER_CERT";
  if (parameters.signMode === "AUTO") return "SERVER";
  if (parameters.signMode === "DEVICE") return "DEVICE";
  return parameters.certType;
};

// A device key never leaves the device: only which key, and its public certificate, are sent.
const deviceFields = (
  parameters: CertSignParameters,
  device: HardwareCertificateInfo | null | undefined,
) =>
  parameters.signMode === "DEVICE"
    ? {
        deviceCertType: parameters.certType,
        deviceCertificate: device?.certificate,
        alias: parameters.alias,
        pkcs11LibraryPath: parameters.pkcs11LibraryPath,
        pkcs11Slot: parameters.pkcs11Slot,
        requireToken: parameters.requireToken,
      }
    : {};

/** A participant's submission: certificate and stamp as cert-sign sends them, plus page marks. */
export function buildSignRequestFormData(
  parameters: CertSignParameters,
  marks: SignaturePreview[],
  device?: HardwareCertificateInfo | null,
): FormData {
  const apiParams = {
    certType: certTypeOf(parameters),
    ...(parameters.signMode === "MANUAL"
      ? { password: parameters.password }
      : {}),
    ...deviceFields(parameters, device),
  } as CertSignApiParams;
  const form = objectToFormData(
    withStampLanguage(
      withSignatureAppearance(apiParams, parameters),
      parameters,
    ),
    certSignFiles(parameters),
  );
  if (marks.length > 0) {
    form.append(
      "wetSignaturesData",
      JSON.stringify(
        marks.map((mark) => ({
          type: mark.signatureType,
          data: mark.signatureData,
          page: mark.pageIndex,
          x: mark.x,
          y: mark.y,
          width: mark.width,
          height: mark.height,
        })),
      ),
    );
  }
  return form;
}

/** A participant's starting choices: the owner's stamp settings and the account certificate. */
export const initialSignRequestParameters = (
  signRequest: SignRequestDetail,
): CertSignParameters => ({
  ...defaultParameters,
  signMode: "PERSONAL",
  showSignature:
    Boolean(signRequest.showSignature) && !signRequest.includeSummaryPage,
  showWatermark: Boolean(signRequest.showLogo),
  showCertificateDetails: Boolean(signRequest.showCertificateDetails),
  pageNumber: signRequest.pageNumber ?? 1,
  reason: signRequest.reason ?? "",
  location: signRequest.location ?? "",
});
