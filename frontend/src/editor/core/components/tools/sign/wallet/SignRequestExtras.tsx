import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { alert } from "@editor/components/toast";
import {
  requestSigningIntent,
  type SigningIntent,
} from "@editor/utils/pendingSigningIntent";
import apiClient from "@editor/services/apiClient";
import { useFileActions } from "@editor/contexts/FileContext";
import { useNavigationActions } from "@editor/contexts/NavigationContext";
import { useSignature } from "@editor/contexts/SignatureContext";
import {
  CertificateConfigModal,
  type CertificateSubmitData,
} from "@editor/components/tools/certSign/modals/CertificateConfigModal";
import {
  setActiveSignRequest,
  type ActiveSignRequest,
} from "@editor/hooks/signing/activeSignRequest";
import {
  buildSignRequestFormData,
  type WetMark,
} from "@editor/utils/signRequestSubmission";
import styles from "@editor/components/tools/sign/wallet/SignRequestExtras.module.css";

/** Who asked for the signature, shown above the signatures while signing a request. */
export function SignRequestBanner({ active }: { active: ActiveSignRequest }) {
  const { t } = useTranslation();
  const { request } = active;
  return (
    <div className={styles.banner} data-testid="sign-request-banner">
      <span className={styles.bannerTitle}>
        {t("sign.request.from", "{{owner}} asked you to sign", {
          owner: request.ownerUsername,
        })}
      </span>
      {request.message && (
        <span className={styles.bannerMessage}>{request.message}</span>
      )}
    </div>
  );
}

interface SignRequestActionsProps {
  active: ActiveSignRequest;
  count: number;
  disabled: boolean;
  /** The marks placed on the document, in the form the request takes them. */
  readMarks: () => Promise<WetMark[]>;
  onBeforeSubmit: () => void;
}

/**
 * Finishes a request instead of applying: the marks and a certificate signature go to the
 * request, and the workspace copy of the document is closed.
 */
export function SignRequestActions({
  active,
  count,
  disabled,
  readMarks,
  onBeforeSubmit,
}: SignRequestActionsProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { actions: fileActions } = useFileActions();
  const { actions: navigationActions } = useNavigationActions();
  const { setSignaturesApplied } = useSignature();
  const [certificateOpen, setCertificateOpen] = useState(false);
  const [busy, setBusy] = useState<"sign" | "decline" | null>(null);
  const { request, fileId } = active;
  const requestUrl = `/api/v1/security/cert-sign/sign-requests/${request.sessionId}`;

  const leave = async (intent: SigningIntent) => {
    setActiveSignRequest(null);
    // The copy only existed to sign the request.
    await fileActions.removeFiles([fileId], true);
    requestSigningIntent(intent);
    navigate("/shared-sign");
  };

  // The request now holds the outcome, so the marks on the copy aren't unsaved work.
  // Its page shows that outcome next.
  const finish = async () => {
    setSignaturesApplied(true);
    await leave({ kind: "request", sessionId: request.sessionId });
  };

  // Errors are left to the certificate dialog, which shows the server's reason.
  const submit = async (
    certData: CertificateSubmitData,
    reason?: string,
    location?: string,
  ) => {
    const formData = buildSignRequestFormData(
      certData,
      request,
      await readMarks(),
      reason,
      location,
    );
    if (!formData) {
      throw new Error(
        t(
          "certSign.collab.signRequest.noCertificate",
          "Please select a certificate file",
        ),
      );
    }
    setBusy("sign");
    try {
      await apiClient.post(`${requestUrl}/sign`, formData, {
        suppressErrorToast: true,
      });
    } finally {
      setBusy(null);
    }
    alert({
      alertType: "success",
      title: t("success"),
      body: t("signMenu.submitted", "Submitted · awaiting finalization"),
      expandable: false,
      durationMs: 2500,
    });
    setCertificateOpen(false);
    await finish();
  };

  const decline = async () => {
    setBusy("decline");
    try {
      await apiClient.post(`${requestUrl}/decline`);
      alert({
        alertType: "success",
        title: t("success"),
        body: t("signRequest.declined", "Sign request declined"),
        expandable: false,
        durationMs: 2500,
      });
      await finish();
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Button
        fullWidth
        leftSection={<Icon name="check" size={18} />}
        onClick={() => {
          onBeforeSubmit();
          setCertificateOpen(true);
        }}
        disabled={disabled || busy !== null}
        data-testid="complete-and-sign"
      >
        {t("certSign.collab.signRequest.completeAndSign", "Complete & Sign")}
      </Button>
      <div className={styles.secondary}>
        <Button
          variant="tertiary"
          size="sm"
          overflow="hidden"
          leftSection={<Icon name="arrow-left" size={16} />}
          onClick={() =>
            navigationActions.requestNavigation(() => void leave("list"))
          }
          disabled={busy !== null}
        >
          {t("sign.request.later", "Sign later")}
        </Button>
        <Button
          variant="tertiary"
          size="sm"
          overflow="hidden"
          accent="danger"
          leftSection={<Icon name="circle-x" size={16} />}
          onClick={() => void decline()}
          loading={busy === "decline"}
          disabled={disabled || busy === "sign"}
        >
          {t("certSign.collab.signRequest.decline", "Decline Request")}
        </Button>
      </div>
      <CertificateConfigModal
        opened={certificateOpen}
        onClose={() => setCertificateOpen(false)}
        onSign={submit}
        signatureCount={count}
        disabled={busy === "sign"}
        defaultReason={request.reason || ""}
        defaultLocation={request.location || ""}
      />
    </>
  );
}
