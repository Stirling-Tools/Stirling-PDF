import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Modal } from "@editor/ui/Modal";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { uniqueName } from "@editor/utils/uniqueName";
import {
  PHONE_DRAWING_CLEANUP,
  cleanUpSignatureImage,
} from "@editor/utils/signatureImage";
import type { MobileSignaturePayload } from "@editor/components/tools/sign/MobileSignatureModal";
import { DrawSignaturePanel } from "@editor/components/tools/sign/createSignature/DrawSignaturePanel";
import { TypeSignaturePanel } from "@editor/components/tools/sign/createSignature/TypeSignaturePanel";
import { UploadSignaturePanel } from "@editor/components/tools/sign/createSignature/UploadSignaturePanel";
import { PhoneSignaturePanel } from "@editor/components/tools/sign/createSignature/PhoneSignaturePanel";
import {
  SaveSignatureOptions,
  toSaveChoice,
  type SaveLibraryLimits,
  type SaveOptionsState,
} from "@editor/components/tools/sign/createSignature/SaveSignatureOptions";
import {
  CREATE_TAB_ICONS,
  createTabLabel,
  createTabs,
  defaultSignatureName,
} from "@editor/components/tools/sign/createSignature/createTabs";
import type {
  CreateTab,
  CreatedSignature,
  SaveChoice,
  SignaturePanelHandle,
  TypePanelHandle,
  UploadPanelHandle,
} from "@editor/components/tools/sign/createSignature/types";
import { useTabReadiness } from "@editor/components/tools/sign/createSignature/useTabReadiness";
import styles from "@editor/components/tools/sign/createSignature/CreateSignatureModal.module.css";

interface CreateSignatureModalProps {
  initialTab: CreateTab;
  onClose: () => void;
  onCreate: (
    created: CreatedSignature,
    save: SaveChoice | null,
  ) => Promise<void>;
  limits: SaveLibraryLimits;
  showPhoneTab: boolean;
  existingLabels: string[];
  /** Off for signers with no library to save to, such as guests signing by link. */
  showSaveOptions?: boolean;
}

export function CreateSignatureModal({
  initialTab,
  onClose,
  onCreate,
  limits,
  showPhoneTab,
  existingLabels,
  showSaveOptions = true,
}: CreateSignatureModalProps) {
  const { t } = useTranslation();
  const tabs = createTabs(showPhoneTab);
  const [tab, setTab] = useState<CreateTab>(
    tabs.includes(initialTab) ? initialTab : "draw",
  );
  const { ready, handlers } = useTabReadiness();
  const [phoneResult, setPhoneResult] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveOptionsState>({
    enabled: limits.canSave || limits.canShare,
    label: null,
    scope: "personal",
    makeDefault: false,
  });
  const [submitting, setSubmitting] = useState(false);
  const drawRef = useRef<SignaturePanelHandle>(null);
  const typeRef = useRef<TypePanelHandle>(null);
  const uploadRef = useRef<UploadPanelHandle>(null);

  const defaultLabel = uniqueName(defaultSignatureName(t, tab), existingLabels);

  const handlePhoneReceived = useCallback(
    async (payload: MobileSignaturePayload) => {
      if (payload.kind === "photo") {
        uploadRef.current?.loadSource(payload.dataUrl, "phone-photo.png");
        setTab("upload");
        return;
      }
      if (payload.kind === "text") {
        typeRef.current?.setName(payload.text, {
          fontFamily: payload.fontFamily,
          textColor: payload.color,
        });
        setTab("type");
        return;
      }
      try {
        const dataUrl = await cleanUpSignatureImage(
          payload.dataUrl,
          PHONE_DRAWING_CLEANUP,
        );
        setPhoneResult(dataUrl);
        handlers.phone(true);
      } catch (error) {
        setPhoneResult(null);
        handlers.phone(false);
        throw error;
      }
    },
    [handlers],
  );

  async function currentResult(): Promise<CreatedSignature | null> {
    if (tab === "phone") {
      return phoneResult
        ? { source: "phone", type: "canvas", dataUrl: phoneResult }
        : null;
    }
    const panels = { draw: drawRef, type: typeRef, upload: uploadRef };
    return (await panels[tab].current?.getResult()) ?? null;
  }

  async function handleUse() {
    setSubmitting(true);
    try {
      const created = await currentResult();
      if (created) {
        await onCreate(created, toSaveChoice(saveState, defaultLabel, limits));
      }
    } finally {
      setSubmitting(false);
    }
  }

  const tabOptions = tabs.map((value) => ({
    value,
    label: (
      <span className={styles.tabLabel}>
        <Icon name={CREATE_TAB_ICONS[value]} size={15} />
        {createTabLabel(t, value)}
      </span>
    ),
  }));

  const footer = (
    <div className={styles.footer}>
      <Button variant="tertiary" onClick={onClose} disabled={submitting}>
        {t("sign.wallet.create.cancel", "Cancel")}
      </Button>
      <Button
        leftSection={<Icon name="check" size={16} />}
        onClick={handleUse}
        disabled={!ready[tab]}
        loading={submitting}
        data-testid="use-signature"
      >
        {t("sign.wallet.create.use", "Use signature")}
      </Button>
    </div>
  );

  return (
    <Modal
      open
      onClose={() => {
        if (!submitting) onClose();
      }}
      title={t("sign.wallet.create.title", "New signature")}
      subtitle={t(
        "sign.wallet.create.subtitle",
        "Create it once, reuse it on any document.",
      )}
      width="lg"
      footer={footer}
      disableBackdropClose
      disableEscapeClose={submitting || Object.values(ready).some(Boolean)}
    >
      <div className={styles.body}>
        <SegmentedControl
          options={tabOptions}
          value={tab}
          onChange={setTab}
          fullWidth
          ariaLabel={t("sign.wallet.create.method", "How to create it")}
        />
        <div hidden={tab !== "draw"}>
          <DrawSignaturePanel ref={drawRef} onReadyChange={handlers.draw} />
        </div>
        <div hidden={tab !== "type"}>
          <TypeSignaturePanel
            ref={typeRef}
            onReadyChange={handlers.type}
            saveEnabled={
              saveState.enabled &&
              (limits.canSave ||
                (limits.canShare && saveState.scope === "shared"))
            }
            canSaveInitials={
              saveState.scope === "shared" ||
              (limits.remainingSlots ?? limits.maxLimit) >= 2
            }
          />
        </div>
        <div hidden={tab !== "upload"}>
          <UploadSignaturePanel
            ref={uploadRef}
            onReadyChange={handlers.upload}
          />
        </div>
        {showPhoneTab && (
          <div hidden={tab !== "phone"}>
            <PhoneSignaturePanel
              active={tab === "phone"}
              received={phoneResult}
              onReceived={handlePhoneReceived}
            />
          </div>
        )}
        {showSaveOptions && (
          <SaveSignatureOptions
            value={saveState}
            onChange={setSaveState}
            defaultLabel={defaultLabel}
            limits={limits}
          />
        )}
      </div>
    </Modal>
  );
}
