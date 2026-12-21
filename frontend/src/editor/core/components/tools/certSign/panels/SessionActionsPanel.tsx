import { useState } from "react";
import { Stack, Text, Group } from "@mantine/core";
import { Button } from "@editor/ui/Button";
import { Modal } from "@editor/ui/Modal";
import { StatusBadge } from "@editor/ui/StatusBadge";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Icon } from "@editor/ui/Icon";
import type { SessionDetail } from "@editor/types/signingSession";
import "@editor/components/shared/signing/signingDetail.css";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";

interface SessionActionsPanelProps {
  session: SessionDetail;
  onFinalize: () => void;
  onLoadSignedPdf: () => void;
  finalizing: boolean;
  loadingPdf: boolean;
  disabled?: boolean;
}

interface FinalizeState {
  signed: number;
  allSigned: boolean;
  awaitingDevices: number;
}

function finalizeHint(t: TFunction, state: FinalizeState): string {
  if (state.awaitingDevices > 0) {
    return t(
      "signingDetail.awaitingDevicesHint",
      "Waiting for {{count}} participants to sign on their own devices. You can wait, or finalize without their signatures.",
      { count: state.awaitingDevices },
    );
  }
  if (state.signed === 0) {
    return t(
      "certSign.collab.finalize.requiresSignature",
      "At least one participant must sign before you can finalize.",
    );
  }
  if (state.allSigned) {
    return t(
      "signingDetail.allSigned",
      "Everyone has signed. Review the document, then finalize.",
    );
  }
  return t(
    "signingDetail.earlyHint",
    "You can finalize now with the signatures received, or wait for the remaining participants.",
  );
}

function finalizeLabel(t: TFunction, state: FinalizeState): string {
  if (state.awaitingDevices > 0) {
    return t(
      "certSign.collab.finalize.withoutDevices",
      "Finalize without device signatures",
    );
  }
  if (state.allSigned) {
    return t("certSign.collab.finalize.button", "Finalize and Load Signed PDF");
  }
  return t(
    "certSign.collab.finalize.early",
    "Finalize with Current Signatures",
  );
}

export const SessionActionsPanel: React.FC<SessionActionsPanelProps> = ({
  session,
  onFinalize,
  onLoadSignedPdf,
  finalizing,
  loadingPdf,
  disabled = false,
}) => {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const signed = session.participants.filter((p) => p.status === "SIGNED");
  // Finishing now drops the signatures still due from participants' devices.
  const waitingOnDevice = new Set(session.awaitingDeviceSignatures ?? []);
  const included = signed.filter((p) => !waitingOnDevice.has(p.id));
  const excluded = session.participants.filter((p) => !included.includes(p));
  const state: FinalizeState = {
    signed: signed.length,
    allSigned:
      signed.length > 0 && signed.length === session.participants.length,
    awaitingDevices: waitingOnDevice.size,
  };

  return (
    <div className="signing-detail__section">
      <h3>
        {session.finalized
          ? t("signingDetail.finalDocument", "Signed document")
          : t("signingDetail.finalizeTitle", "Finalize document")}
      </h3>
      <p className="signing-detail__hint">
        {session.finalized
          ? t(
              "signingDetail.finalReady",
              "Your signed PDF is ready to open in the workbench.",
            )
          : finalizeHint(t, state)}
      </p>
      {session.finalized ? (
        <Button
          leftSection={<Icon name="folder-open" size={18} />}
          fullWidth
          onClick={onLoadSignedPdf}
          loading={loadingPdf}
        >
          {t(
            "certSign.collab.sessionDetail.loadSignedPdf",
            "Load Signed PDF into Active Files",
          )}
        </Button>
      ) : (
        <>
          <Button
            leftSection={<Icon name="circle-check" size={18} />}
            fullWidth
            onClick={() => setConfirming(true)}
            disabled={signed.length === 0 || disabled}
            loading={finalizing}
          >
            {finalizeLabel(t, state)}
          </Button>
          <Modal
            open={confirming}
            onClose={() => setConfirming(false)}
            title={t(
              "certSign.collab.finalize.confirmTitle",
              "Finalize this signing session?",
            )}
            subtitle={<PrivateContent>{session.documentName}</PrivateContent>}
            footer={
              <Group justify="flex-end">
                <Button
                  variant="secondary"
                  onClick={() => setConfirming(false)}
                >
                  {t("cancel", "Cancel")}
                </Button>
                <Button
                  disabled={signed.length === 0 || disabled || finalizing}
                  onClick={() => {
                    setConfirming(false);
                    onFinalize();
                  }}
                >
                  {t(
                    "certSign.collab.finalize.confirmAction",
                    "Confirm and finalize",
                  )}
                </Button>
              </Group>
            }
          >
            <Stack gap="lg">
              <Text size="sm">
                {t(
                  "certSign.collab.finalize.confirmDescription",
                  "Finalizing closes this session. No more signatures can be submitted.",
                )}
              </Text>
              <section className="signing-finalize__group">
                <StatusBadge tone="success">
                  {t(
                    "certSign.collab.finalize.included",
                    "Signatures included",
                  )}{" "}
                  · {included.length}
                </StatusBadge>
                <ul className="signing-finalize__list">
                  {included.map((p) => (
                    <li key={p.id}>
                      <Icon
                        name="circle-check"
                        size={16}
                        style={{ color: "var(--c-success)" }}
                      />
                      <span className={privateContentClassName}>
                        {p.name || p.email}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
              {excluded.length > 0 && (
                <section className="signing-finalize__group">
                  <Text size="sm" fw={600}>
                    {t(
                      "certSign.collab.finalize.excluded",
                      "Participants whose signatures will not be included",
                    )}
                  </Text>
                  <ul className="signing-finalize__list">
                    {excluded.map((p) => (
                      <li key={p.id}>
                        <Icon
                          name={p.status === "DECLINED" ? "circle-x" : "clock"}
                          size={16}
                          style={{ color: "var(--c-text-muted)" }}
                        />
                        <span className={privateContentClassName}>
                          {p.name || p.email} —{" "}
                          {p.status === "DECLINED"
                            ? t("certSign.declined", "Declined")
                            : t("certSign.pending", "Pending")}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </Stack>
          </Modal>
        </>
      )}
    </div>
  );
};
