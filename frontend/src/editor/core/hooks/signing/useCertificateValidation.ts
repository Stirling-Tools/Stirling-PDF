import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import apiClient from "@editor/services/apiClient";
import {
  defaultParameters,
  validateCertSignParameters,
  type CertSignParameters,
} from "@editor/hooks/tools/certSign/useCertSignParameters";
import { keystoreFiles } from "@editor/hooks/tools/certSign/useCertSignOperation";
import { objectToFormData } from "@editor/hooks/tools/shared/toolApiMapping";

export type CertificateValidation =
  | { status: "idle" }
  | { status: "validating" }
  | { status: "valid"; subjectName: string | null; notAfter: string | null }
  | { status: "error"; message: string };

interface ValidationResponse {
  valid: boolean;
  subjectName: string | null;
  notAfter: string | null;
  error: string | null;
}

/**
 * Checks an uploaded certificate with the server as it is chosen, so a wrong password or an
 * expired certificate shows before signing. Other sources need no upload and stay idle.
 */
export function useCertificateValidation(
  parameters: CertSignParameters,
  participantToken?: string,
): CertificateValidation {
  const { t } = useTranslation();
  const [validation, setValidation] = useState<CertificateValidation>({
    status: "idle",
  });
  const { signMode, certType, password, p12File, jksFile } = parameters;
  const { privateKeyFile, certFile } = parameters;
  const payload = useMemo(() => {
    const upload: CertSignParameters = {
      ...defaultParameters,
      signMode,
      certType,
      password,
      p12File,
      jksFile,
      privateKeyFile,
      certFile,
    };
    if (signMode !== "MANUAL" || !validateCertSignParameters(upload)) {
      return null;
    }
    const form = objectToFormData(
      { certType, password },
      keystoreFiles(upload),
    );
    if (participantToken) form.append("participantToken", participantToken);
    return form;
  }, [
    signMode,
    certType,
    password,
    p12File,
    jksFile,
    privateKeyFile,
    certFile,
    participantToken,
  ]);

  useEffect(() => {
    if (!payload) {
      setValidation({ status: "idle" });
      return;
    }
    const abort = new AbortController();
    setValidation({ status: "validating" });
    const timer = setTimeout(async () => {
      try {
        const { data } = await apiClient.post<ValidationResponse>(
          participantToken
            ? "/api/v1/workflow/participant/validate-certificate"
            : "/api/v1/security/cert-sign/validate-certificate",
          payload,
          { signal: abort.signal, suppressErrorToast: true },
        );
        setValidation(
          data.valid
            ? {
                status: "valid",
                subjectName: data.subjectName,
                notAfter: data.notAfter,
              }
            : {
                status: "error",
                message:
                  data.error ??
                  t(
                    "certSign.collab.signRequest.certModal.certInvalidFallback",
                    "Invalid certificate",
                  ),
              },
        );
      } catch {
        if (abort.signal.aborted) return;
        setValidation({
          status: "error",
          message: t(
            "certSign.collab.signRequest.certModal.certNetworkError",
            "Could not validate certificate",
          ),
        });
      }
    }, 600);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [payload, participantToken, t]);

  return validation;
}
