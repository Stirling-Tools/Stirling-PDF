import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Tabs } from "@editor/ui/Tabs";
import { Button } from "@editor/ui/Button";
import { ToggleSwitch } from "@editor/ui/ToggleSwitch";
import { alert } from "@editor/components/toast";
import { useCertSignSuite } from "@editor/components/tools/certSign/panels/useCertSignSuite";
import "@editor/components/shared/signing/signingDetail.css";
import "@editor/components/tools/sign/SignAndCertifyPanel.css";

type SignTab = "sign" | "certificate";

interface SignAndCertifyPanelProps {
  /** The signature wallet, without its own apply button. */
  wallet: ReactNode;
  placedCount: number;
  applying: boolean;
  disabled: boolean;
  /** Burns the placed marks into the document; false when that failed. */
  onApply: () => Promise<boolean>;
}

/**
 * Sign's settings as two tabs: the marks to place, and an optional digital
 * certificate applied over them. One button does both, marks first, because a
 * change after certifying would break the certificate's signature.
 */
export function SignAndCertifyPanel({
  wallet,
  placedCount,
  applying,
  disabled,
  onApply,
}: SignAndCertifyPanelProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<SignTab>("sign");
  const [certify, setCertify] = useState(false);
  const certificate = useCertSignSuite({ disabled: disabled || applying });

  const certificateReady = !certify || certificate.canSubmit;
  const ready =
    (placedCount > 0 || certify) && certificateReady && !disabled && !applying;
  const label = certify
    ? placedCount > 0
      ? t("sign.certify.applyAndCertify", "Apply and sign with certificate")
      : t("sign.certify.certifyOnly", "Sign with certificate")
    : placedCount === 0
      ? t("sign.wallet.applyEmpty", "Apply signatures")
      : t("sign.wallet.apply", "Apply {{count}} signatures", {
          count: placedCount,
        });

  const run = async () => {
    if (placedCount > 0 && !(await onApply())) return;
    if (!certify) return;
    alert({
      alertType: "neutral",
      title: t("sign.certify.mockTitle", "Certificate signing not connected"),
      body: t(
        "sign.certify.mockBody",
        "This design preview applies your marks only. The certificate step is not sent yet.",
      ),
    });
  };

  return (
    <div className="sign-certify">
      <Tabs<SignTab>
        items={[
          { key: "sign", label: t("signingDetail.tabSign", "Sign") },
          {
            key: "certificate",
            label: t("signingDetail.tabCertificate", "Digital certificate"),
            // Marks a chosen certificate that still holds back the button.
            dotColor: certificateReady ? undefined : "var(--c-warning)",
          },
        ]}
        activeKey={tab}
        onChange={setTab}
        variant="underline"
        ariaLabel={t("signingDetail.signingSteps", "Signing steps")}
      />
      {/* Both stay mounted, so the marks in hand and the chosen certificate
          survive switching. */}
      <div className="sign-certify__panel" hidden={tab !== "sign"}>
        {wallet}
      </div>
      <div className="sign-certify__panel" hidden={tab !== "certificate"}>
        <ToggleSwitch
          checked={certify}
          onChange={setCertify}
          disabled={disabled || applying}
          label={t("sign.certify.toggle", "Sign with a digital certificate")}
          description={t(
            "sign.certify.toggleBody",
            "Proves who signed and shows if the PDF changes afterwards.",
          )}
        />
        {certify && certificate.fields}
      </div>
      <Button
        fullWidth
        onClick={() => void run()}
        disabled={!ready}
        loading={applying}
        data-testid="apply-signatures"
      >
        {label}
      </Button>
    </div>
  );
}
