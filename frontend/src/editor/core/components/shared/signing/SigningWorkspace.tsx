import { useNavigate } from "react-router-dom";
import { EDITOR_BASENAME } from "@editor/routes/editorBasename";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Center,
  Group,
  Loader,
  Modal,
  Stack,
  Text,
} from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { ToolPanelHeader } from "@editor/components/shared/ToolPanelHeader";
import { getSigningOrigin } from "@editor/utils/signingOrigin";
import { SigningSessionsTable } from "@editor/components/shared/signing/SigningSessionsTable";
import { useGroupSigningEnabled } from "@editor/hooks/useGroupSigningEnabled";
import { useAuth } from "@editor/auth/UseSession";
import { useSigningSessionController } from "@editor/hooks/signing/useSigningSessionController";
import { useAllFiles } from "@editor/contexts/FileContext";
import { useViewer } from "@editor/contexts/ViewerContext";
import { useNavigationGuard } from "@editor/contexts/NavigationContext";
import { SigningDocumentPicker } from "@editor/components/shared/signing/SigningDocumentPicker";
import { useSigningOverlay } from "@editor/contexts/SigningOverlayContext";
import { RequestSignaturesPanel } from "@editor/components/shared/signing/request/RequestSignaturesPanel";
import { SessionDetailPanel } from "@editor/components/tools/certSign/panels/SessionDetailPanel";
import SignRequestPanel from "@editor/components/tools/certSign/panels/SignRequestPanel";
import {
  collectSigningItems,
  getSigningItemToOpen,
  type SigningItem,
} from "@editor/utils/signingItems";
import { useSigningActivity } from "@editor/hooks/signing/useSigningActivity";
import {
  requestSigningIntent,
  usePendingSigningIntent,
} from "@editor/utils/pendingSigningIntent";
import "@editor/components/shared/signing/signing.css";
import { BASE_PATH } from "@editor/constants/app";
import { alert } from "@editor/components/toast";
import { samplePage } from "@editor/components/shared/signing/sampleSigningPages";

const Viewer = lazy(() => import("@editor/components/viewer/Viewer"));

/** Guests are told to sign in rather than that the server has signing off. */
function SigningUnavailableNotice() {
  const { t } = useTranslation();
  const { isAnonymous } = useAuth();
  if (isAnonymous) {
    return (
      <Alert
        color="yellow"
        title={t("sharedSign.signInRequiredTitle", "Sign in required")}
      >
        {t(
          "sharedSign.signInRequiredBody",
          "Sign in to request signatures and see requests sent to you.",
        )}
      </Alert>
    );
  }
  return (
    <Alert>
      {t(
        "sharedSign.disabledBody",
        "Collaborative signing isn't enabled on this server.",
      )}
    </Alert>
  );
}

/** Owns session navigation and gives the document and signing controls their own workspace. */
export default function SigningWorkspace() {
  const { t } = useTranslation();
  const enabled = useGroupSigningEnabled();
  const navigate = useNavigate();
  const { requestNavigation } = useNavigationGuard();
  const controller = useSigningSessionController(enabled, () =>
    navigate(EDITOR_BASENAME),
  );
  const { overlay, setOverlay } = useSigningOverlay();
  const { files } = useAllFiles();
  const { activeFileIndex } = useViewer();
  const pdfs = files.filter((file) => file.name.toLowerCase().endsWith(".pdf"));
  const [documentId, setDocumentId] = useState<string | null>(
    pdfs.find((file) => file.fileId === files[activeFileIndex]?.fileId)
      ?.fileId ?? (pdfs.length === 1 ? pdfs[0].fileId : null),
  );
  const document = pdfs.find((file) => file.fileId === documentId);
  const [uploading, setUploading] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [listRevision, setListRevision] = useState(0);
  const [opening, setOpening] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A development sample opened from the list, with the PDF it shows.
  const [sample, setSample] = useState<{
    item: SigningItem;
    pdf: File;
  } | null>(null);
  const openSample = async (item: SigningItem) => {
    const bytes = await (await fetch(`${BASE_PATH}/samples/Sample.pdf`)).blob();
    setSample({
      item,
      pdf: new File([bytes], item.documentName, { type: "application/pdf" }),
    });
  };
  // The owner's page shows its document through the overlay, as the session
  // controller does for real sessions; signer pages set their own.
  useEffect(() => {
    if (!sample) return;
    if (sample.item.kind === "session") setOverlay({ file: sample.pdf });
    return () => setOverlay(null);
  }, [sample, setOverlay]);
  // Built once per opened sample: the pages treat new data as a new request.
  const samplePanel = useMemo(
    () =>
      sample &&
      samplePage(sample.item, sample.pdf, {
        onBack: () => setSample(null),
        onAction: async () => {
          alert({
            alertType: "neutral",
            title: t("signWorkspace.sampleTitle", "Sample session"),
            body: t(
              "signWorkspace.sampleBody",
              "Nothing is sent or saved for a sample.",
            ),
            durationMs: 2500,
          });
        },
      }),
    [sample, t],
  );
  const pendingIntent = usePendingSigningIntent();
  const sessions = useMemo(
    () => collectSigningItems(controller.signRequests, controller.mySessions),
    [controller.signRequests, controller.mySessions],
  );
  const items = useSigningActivity(sessions);

  const openItem = async (item: SigningItem) => {
    setOpening(true);
    setShowCreate(false);
    try {
      const target = getSigningItemToOpen(item);
      if (target.kind === "request") await controller.openSignRequest(target);
      else await controller.openSession(target);
    } finally {
      setOpening(false);
    }
  };

  useEffect(() => {
    if (!pendingIntent || !enabled || controller.loading || opening) return;
    requestSigningIntent(null);
    controller.backToList();
    setError(null);
    setShowCreate(pendingIntent === "create");
    if (typeof pendingIntent === "object") {
      const item = items.find(
        (entry) => entry.sessionId === pendingIntent.sessionId,
      );
      if (item) void openItem(item);
      else
        setError(
          t(
            "signWorkspace.unavailable",
            "This session is no longer available. Refresh the list to see your current sessions.",
          ),
        );
    }
  }, [
    pendingIntent,
    opening,
    enabled,
    controller.loading,
    items,
    controller.backToList,
  ]);

  const detail = (controller.view !== "list" || sample !== null) && !showCreate;
  const currentLocation = showCreate
    ? t("signMenu.request", "Request signatures")
    : detail
      ? (sample?.item.documentName ??
        controller.detailData?.session.documentName ??
        controller.requestData?.signRequest.documentName)
      : null;

  const sectionTitle = showCreate
    ? t("signMenu.request", "Request signatures")
    : (samplePanel?.kind ?? controller.view) === "request"
      ? t("signingDetail.requestTitle", "Signature request")
      : t("signingDetail.sessionTitle", "Signing session");

  // Inside the page, as the library's folders are: the app's own bar stays above.
  // Closing returns to wherever signing was opened from; anything not yet
  // submitted here is lost, so it asks first.
  const path = currentLocation && (
    <ToolPanelHeader
      icon={<Icon name="pen-tool" size={16} />}
      title={sectionTitle}
      onClose={() => {
        if (sample) setSample(null);
        else if (!controller.creating && !uploading && !opening)
          setLeaving(true);
      }}
      closeLabel={t("signWorkspace.leave", "Leave signing")}
    />
  );

  return (
    <section
      className="signing-workspace"
      aria-label={t("signMenu.sessions", "Signing sessions")}
    >
      {!enabled ? (
        <div className="signing-workspace__body">
          <SigningUnavailableNotice />
        </div>
      ) : opening ? (
        <Center h="100%">
          <Loader />
        </Center>
      ) : detail || showCreate ? (
        <div className="signing-workspace__detail">
          <div className="signing-workspace__preview">
            {showCreate && !document ? (
              <div className="request-signatures__picker">
                <SigningDocumentPicker
                  value={null}
                  onChange={setDocumentId}
                  disabled={controller.creating}
                  loading={uploading}
                  onLoadingChange={setUploading}
                />
              </div>
            ) : overlay?.file ? (
              <Suspense
                fallback={
                  <Center h="100%">
                    <Loader />
                  </Center>
                }
              >
                <Viewer
                  previewFile={overlay.file}
                  signaturePreviews={overlay.signaturePreviews}
                  signaturePreviewsReadOnly={overlay.signaturePreviewsReadOnly}
                  readOnlySignaturePreviews={overlay.readOnlySignaturePreviews}
                  signaturePlacementMode={overlay.signaturePlacementMode}
                  signaturePlacementData={overlay.signaturePlacementData}
                  signaturePlacementType={overlay.signaturePlacementType}
                  onSignaturePreviewsChange={overlay.onSignaturePreviewsChange}
                  signatureOverlayApiRef={overlay.signatureOverlayApiRef}
                />
              </Suspense>
            ) : (
              <div className="signing-workspace__empty">
                {t("signWorkspace.noPreview", "Document preview unavailable")}
              </div>
            )}
          </div>
          <div className="signing-workspace__panel">
            {path}
            {showCreate && error && (
              <Alert m="md" color="red">
                {error}
              </Alert>
            )}
            {showCreate && (
              <RequestSignaturesPanel
                document={document ?? null}
                onChangeDocument={() => setDocumentId(null)}
                creating={controller.creating || uploading}
                onSend={({ settings, userIds, guestEmails, dueDate }) => {
                  if (!document) return;
                  void controller
                    .createSession(
                      settings,
                      userIds,
                      guestEmails,
                      dueDate,
                      document,
                    )
                    .then((ok) => {
                      if (!ok) return;
                      setShowCreate(false);
                      setListRevision((revision) => revision + 1);
                    });
                }}
              />
            )}
            {samplePanel?.kind === "detail" && (
              <SessionDetailPanel
                key={sample?.item.sessionId}
                data={samplePanel.data}
              />
            )}
            {samplePanel?.kind === "request" && (
              <SignRequestPanel
                key={sample?.item.sessionId}
                data={samplePanel.data}
                initialDebug={samplePanel.debug}
              />
            )}
            {!samplePanel &&
              !showCreate &&
              controller.view === "detail" &&
              controller.detailData && (
                <SessionDetailPanel data={controller.detailData} />
              )}
            {!samplePanel &&
              !showCreate &&
              controller.view === "request" &&
              controller.requestData && (
                <SignRequestPanel data={controller.requestData} />
              )}
          </div>
        </div>
      ) : null}
      {enabled && !opening && !detail && !showCreate && (
        <ToolPanelHeader
          icon={<Icon name="pen-tool" size={16} />}
          title={t("signMenu.sessions", "Signing sessions")}
          onClose={() => navigate(getSigningOrigin()?.path ?? EDITOR_BASENAME)}
          closeLabel={t("signWorkspace.leave", "Leave signing")}
        />
      )}
      {enabled && (
        <div
          className="signing-workspace__body"
          hidden={opening || detail || showCreate}
        >
          {error && (
            <Alert mb="md" color="red">
              {error}
            </Alert>
          )}
          <SigningSessionsTable
            key={listRevision}
            items={items}
            loading={controller.loading}
            onCreate={() => setShowCreate(true)}
            onOpen={(item) => {
              void openItem(item);
            }}
            onOpenSample={(item) => {
              void openSample(item);
            }}
            onRefresh={() => {
              void controller.refetch();
            }}
          />
        </div>
      )}
      <Modal
        opened={leaving}
        onClose={() => setLeaving(false)}
        title={
          showCreate
            ? t("signWorkspace.leaveRequestTitle", "Discard this request?")
            : t("signWorkspace.leaveTitle", "Leave signing session?")
        }
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            {showCreate
              ? t(
                  "signWorkspace.leaveRequestBody",
                  "Recipients and fields you've added haven't been sent and will be lost.",
                )
              : t(
                  "signWorkspace.leaveBody",
                  "Signatures you've placed but not submitted will be lost.",
                )}
          </Text>
          <Group justify="flex-end" gap="sm">
            <Button variant="secondary" onClick={() => setLeaving(false)}>
              {t("cancel", "Cancel")}
            </Button>
            <Button
              accent="danger"
              onClick={() => {
                setLeaving(false);
                navigate(getSigningOrigin()?.path ?? EDITOR_BASENAME);
              }}
            >
              {t("signWorkspace.leaveConfirm", "Leave")}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </section>
  );
}
