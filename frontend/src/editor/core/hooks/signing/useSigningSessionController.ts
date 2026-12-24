import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isAxiosError } from "axios";
import apiClient from "@editor/services/apiClient";
import { serverErrorReason } from "@editor/services/errorUtils";
import { alert } from "@editor/components/toast";
import { fileStorage } from "@editor/services/fileStorage";
import { createFileFromApiResponse } from "@editor/utils/fileResponseUtils";
import {
  SignRequestSummary,
  SignRequestDetail,
  SessionSummary,
  SessionDetail,
  SessionStampSettings,
} from "@editor/types/signingSession";
import { getSubmittedSignaturePreviews } from "@editor/utils/signingPreviews";
import { needsSignature } from "@editor/utils/signingItems";
import type { StirlingFile } from "@editor/types/fileContext";
import { useFileActions } from "@editor/contexts/FileContext";
import { useSigningOverlay } from "@editor/contexts/SigningOverlayContext";
import { useViewScopedFiles } from "@editor/hooks/tools/shared/useViewScopedFiles";
import { useSigningSessions } from "@editor/hooks/signing/useSigningSessions";
import { markSigningItemSeen } from "@editor/services/signingSeenStore";
import { useAuth } from "@editor/auth/UseSession";

/** The session workflow currently shown in the workspace. */
export type SigningView = "list" | "detail" | "request";

/** The owner's appearance settings as session workflowMetadata; unset keys are omitted, not null. */
export function buildWorkflowMetadata(
  settings: Partial<SessionStampSettings>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries({
      showSignature: settings.showSignature,
      pageNumber: settings.pageNumber,
      reason: settings.reason?.trim() || undefined,
      location: settings.location?.trim() || undefined,
      showLogo: settings.showWatermark,
      showCertificateDetails: settings.showCertificateDetails,
      includeSummaryPage: settings.includeSummaryPage,
    }).filter(([, value]) => value !== undefined && value !== null),
  );
}

/** Data the session-detail panel needs to render and act. */
export interface SigningDetailData {
  session: SessionDetail;
  pdfFile: File | null;
  /** withoutDevices closes a session still waiting for signatures from participants' devices. */
  onFinalize: (withoutDevices?: boolean) => Promise<void>;
  onLoadSignedPdf: () => Promise<void>;
  onAddParticipants: (
    userIds: number[],
    defaultReason?: string,
  ) => Promise<void>;
  onRemoveParticipant: (participantId: number) => Promise<void>;
  onDelete: () => Promise<void>;
  onBack: () => void;
  onRefresh: () => Promise<void>;
  onOpenMyRequest?: () => void;
}

/** Data the sign-request panel needs to render and act. */
export interface SigningRequestData {
  signRequest: SignRequestDetail;
  pdfFile: File;
  onSign: (certificateData: FormData) => Promise<void>;
  onDecline: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onBack: () => void;
  onOpenFiles?: () => void;
  onManageSession?: () => void;
  canSign: boolean;
}

function acknowledgeSession(
  accountId: string | null,
  session: SessionDetail,
  ownRequest?: SignRequestSummary,
): void {
  markSigningItemSeen(accountId, {
    ...session,
    kind: "session",
    ownRequest,
    participantCount: session.participants.length,
    signedCount: session.participants.filter((p) => p.status === "SIGNED")
      .length,
  });
}

function acknowledgeRequest(
  accountId: string | null,
  request: SignRequestDetail,
  ownedSessions: SessionSummary[],
): void {
  markSigningItemSeen(accountId, { ...request, kind: "request" });
  const session = ownedSessions.find(
    (owned) => owned.sessionId === request.sessionId,
  );
  if (!session || !request.participants) return;
  // Polls can race: acknowledge only decisions actually present in the opened preview.
  const visibleParticipants = session.participants?.filter((participant) =>
    request.participants?.some(
      (visible) =>
        visible.id === participant.id && visible.status === participant.status,
    ),
  );
  markSigningItemSeen(accountId, {
    ...session,
    kind: "session",
    participants: visibleParticipants,
    signedCount: request.participants.filter(
      (participant) => participant.status === "SIGNED",
    ).length,
  });
}

/** Finalize has run, so the owner sees the processed PDF. It stays right if the last device signs meanwhile. */
const isProcessed = (session: SessionDetail) =>
  session.finalized || (session.awaitingDeviceSignatures ?? []).length > 0;

/** Changes whenever the server starts serving a different document for the session. */
const documentStage = (session: SessionDetail) =>
  `${session.finalized}:${(session.awaitingDeviceSignatures ?? []).join()}`;

const requestStage = (request: SignRequestDetail) =>
  `${Boolean(request.finalized)}:${Boolean(request.awaitingDevices)}:${(request.participants ?? []).map((p) => p.deviceSignature ?? "").join()}`;

/** True for the 403 the server sends once a participant's access has lapsed, raw text or ProblemDetail. */
async function isParticipantAccessExpired(error: unknown): Promise<boolean> {
  if (!isAxiosError(error) || error.response?.status !== 403) return false;
  const data = error.response.data;
  const reason =
    typeof data === "string" ? data : await serverErrorReason(error);
  return reason?.includes("Participant access expired") ?? false;
}

/** Fetches sessions, creates requests and supplies documents and overlays to the signing workspace. */
export function useSigningSessionController(
  enabled: boolean,
  onOpenFiles?: () => void,
) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const accountId = user?.id ?? null;
  const { signRequests, mySessions, loading, refetch } = useSigningSessions({
    enabled,
    autoRefreshInterval: enabled ? 15000 : 0,
  });
  const ownedSessionsRef = useRef(mySessions);
  const { actions: fileActions } = useFileActions();
  // In viewer mode this is the single displayed file; matches how tools scope
  // their input (see useBaseTool / useViewScopedFiles). Creating a session
  // requires exactly one file.
  const selectedFiles = useViewScopedFiles();
  const { setOverlay } = useSigningOverlay();

  const [creating, setCreating] = useState(false);
  const [view, setView] = useState<SigningView>("list");
  const [detailData, setDetailData] = useState<SigningDetailData | null>(null);
  const [requestData, setRequestData] = useState<SigningRequestData | null>(
    null,
  );
  useEffect(() => {
    ownedSessionsRef.current = mySessions;
    if (view === "request" && requestData) {
      acknowledgeRequest(accountId, requestData.signRequest, mySessions);
    }
  }, [accountId, mySessions, requestData, view]);
  // The session currently shown in the detail view. A refresh checks this at
  // resolve time so a request dispatched before navigation is discarded rather
  // than painting its data onto whatever is now on screen.
  const openDetailSessionIdRef = useRef<string | null>(null);
  const openVersion = useRef(0);
  const requestRefreshVersion = useRef(0);
  const openRequestSessionIdRef = useRef<string | null>(null);
  // Which document is on screen, so a refresh downloads it only when the server's has changed.
  const shownDocumentStage = useRef<string | null>(null);
  const detailRefreshVersion = useRef(0);

  // Leaving the workspace releases its document and signature overlays.
  useEffect(() => {
    return () => {
      openVersion.current += 1;
      setOverlay(null);
    };
  }, [setOverlay]);

  const backToList = useCallback(() => {
    openVersion.current += 1;
    openDetailSessionIdRef.current = null;
    openRequestSessionIdRef.current = null;
    setOverlay(null);
    setDetailData(null);
    setRequestData(null);
    setView("list");
  }, [setOverlay]);

  const handleSign = async (sessionId: string, certificateData: FormData) => {
    const version = openVersion.current;
    requestRefreshVersion.current += 1;
    await apiClient.post(
      `/api/v1/security/cert-sign/sign-requests/${sessionId}/sign`,
      certificateData,
      {
        suppressErrorToast: true,
      },
    );
    alert({
      alertType: "success",
      title: t("success"),
      body: t("signMenu.submitted", "Submitted · awaiting finalization"),
      expandable: false,
      durationMs: 2500,
    });
    if (version === openVersion.current) {
      setRequestData((previous) =>
        previous
          ? {
              ...previous,
              canSign: false,
              signRequest: {
                ...previous.signRequest,
                myStatus: "SIGNED",
                canSign: false,
              },
            }
          : previous,
      );
      await refreshSignRequest(sessionId);
    }
    void refetch();
  };

  const refreshSignRequest = async (sessionId: string) => {
    const version = openVersion.current;
    const refreshVersion = ++requestRefreshVersion.current;
    const isCurrent = () =>
      version === openVersion.current &&
      refreshVersion === requestRefreshVersion.current &&
      openRequestSessionIdRef.current === sessionId;
    try {
      const { data: detail } = await apiClient.get<SignRequestDetail>(
        `/api/v1/security/cert-sign/sign-requests/${sessionId}`,
        { suppressErrorToast: true },
      );
      if (!isCurrent()) return;
      let finalFile: File | undefined;
      const stage = requestStage(detail);
      const processed = detail.finalized || detail.awaitingDevices;
      if (processed && stage !== shownDocumentStage.current) {
        const response = await apiClient.get(
          `/api/v1/security/cert-sign/sign-requests/${sessionId}/document`,
          {
            responseType: "blob",
            suppressErrorToast: true,
          },
        );
        finalFile = new File([response.data], detail.documentName, {
          type: "application/pdf",
        });
      }
      if (!isCurrent()) return;
      shownDocumentStage.current = stage;
      setRequestData((previous) =>
        previous
          ? {
              ...previous,
              signRequest: detail,
              pdfFile: finalFile ?? previous.pdfFile,
              canSign: detail.canSign === true && !detail.finalized,
            }
          : previous,
      );
      acknowledgeRequest(accountId, detail, ownedSessionsRef.current);
    } catch (error) {
      if (!isCurrent()) return;
      if (
        isAxiosError(error) &&
        [403, 404].includes(error.response?.status ?? 0)
      ) {
        backToList();
        void refetch();
      }
      alert({
        alertType: "error",
        title: t("common.error"),
        body: t("signRequest.fetchFailed", "Failed to load sign request"),
        expandable: false,
        durationMs: 3000,
      });
    }
  };

  const handleDecline = async (sessionId: string) => {
    await apiClient.post(
      `/api/v1/security/cert-sign/sign-requests/${sessionId}/decline`,
    );
    alert({
      alertType: "success",
      title: t("success"),
      body: t("signRequest.declined", "Sign request declined"),
      expandable: false,
      durationMs: 2500,
    });
    backToList();
    await refetch();
  };

  const handleFinalize = async (
    sessionId: string,
    documentName: string,
    withoutDevices = false,
  ) => {
    const response = await apiClient.post(
      `/api/v1/security/cert-sign/sessions/${sessionId}/${withoutDevices ? "finish-without-devices" : "finalize"}`,
      null,
      { responseType: "blob" },
    );
    const awaitingDevices = Number(
      response.headers?.["x-awaiting-device-signatures"] ?? 0,
    );
    if (awaitingDevices > 0) {
      alert({
        alertType: "neutral",
        title: t("signingDetail.awaitingDevicesTitle", "Waiting for devices"),
        body: t(
          "signingDetail.awaitingDevicesBody",
          "{{count}} participants sign with a certificate on their own device. The document is final once they have.",
          { count: awaitingDevices },
        ),
        expandable: false,
        durationMs: 4000,
      });
      // The refresh shows the processed document, unless another session was opened meanwhile.
      await handleRefreshSession(sessionId);
      return;
    }
    const signedFile = createFileFromApiResponse(
      response.data,
      response.headers,
      `${documentName}_signed.pdf`,
    );
    await fileActions.addFiles([signedFile], { skipUploadTracking: true });
    alert({
      alertType: "success",
      title: t("success"),
      body: t("certSign.sessions.finalized", "Session finalized"),
      expandable: false,
      durationMs: 2500,
    });
    backToList();
    onOpenFiles?.();
    await refetch();
  };

  const handleLoadSignedPdf = async (
    sessionId: string,
    documentName: string,
  ) => {
    const response = await apiClient.get(
      `/api/v1/security/cert-sign/sessions/${sessionId}/signed-pdf`,
      {
        responseType: "blob",
      },
    );
    const signedFile = createFileFromApiResponse(
      response.data,
      response.headers,
      `${documentName}_signed.pdf`,
    );
    await fileActions.addFiles([signedFile], { skipUploadTracking: true });
    alert({
      alertType: "success",
      title: t("success"),
      body: t("certSign.sessions.loaded", "Signed PDF loaded"),
      expandable: false,
      durationMs: 2500,
    });
    backToList();
    onOpenFiles?.();
  };

  const handleRefreshSession = async (sessionId: string) => {
    // A finished finalize of a session no longer open must not cancel the open one's refresh.
    if (openDetailSessionIdRef.current !== sessionId) return;
    const refreshVersion = ++detailRefreshVersion.current;
    const response = await apiClient.get<SessionDetail>(
      `/api/v1/security/cert-sign/sessions/${sessionId}`,
    );
    const session = response.data;
    // Discard a refresh that resolves after the user navigated away, so we
    // never paint this session's data onto another document.
    if (openDetailSessionIdRef.current !== session.sessionId) return;
    if (refreshVersion !== detailRefreshVersion.current) return;
    const stage = documentStage(session);
    let file: File | null = null;
    if (stage !== shownDocumentStage.current) {
      const version = openVersion.current;
      const { data } = await apiClient.get(
        `/api/v1/security/cert-sign/sessions/${sessionId}/${isProcessed(session) ? "signed-pdf" : "pdf"}`,
        { responseType: "blob" },
      );
      if (
        version !== openVersion.current ||
        refreshVersion !== detailRefreshVersion.current
      ) {
        return;
      }
      shownDocumentStage.current = stage;
      file = new File([data], session.documentName, {
        type: "application/pdf",
      });
    }
    acknowledgeSession(
      accountId,
      session,
      signRequests.find((request) => request.sessionId === sessionId),
    );
    setDetailData((prev) =>
      prev ? { ...prev, session, pdfFile: file ?? prev.pdfFile } : prev,
    );
    // Keep the read-only overlay in sync as participants sign.
    setOverlay((prev) =>
      prev
        ? {
            ...prev,
            file: file ?? prev.file,
            signaturePreviews: getSubmittedSignaturePreviews(session),
          }
        : prev,
    );
  };

  const handleAddParticipants = async (
    sessionId: string,
    userIds: number[],
    defaultReason?: string,
  ) => {
    const requests = userIds.map((userId) => ({
      userId,
      defaultReason: defaultReason || undefined,
      sendNotification: true,
    }));
    await apiClient.post(
      `/api/v1/security/cert-sign/sessions/${sessionId}/participants`,
      requests,
    );
    await handleRefreshSession(sessionId);
    await refetch();
  };

  const handleRemoveParticipant = async (
    sessionId: string,
    participantId: number,
  ) => {
    await apiClient.delete(
      `/api/v1/security/cert-sign/sessions/${sessionId}/participants/${participantId}`,
    );
    await handleRefreshSession(sessionId);
  };

  const handleDeleteSession = async (sessionId: string) => {
    await apiClient.delete(`/api/v1/security/cert-sign/sessions/${sessionId}`);
    alert({
      alertType: "success",
      title: t("success"),
      body: t("certSign.sessions.deleted", "Session deleted"),
      expandable: false,
      durationMs: 2500,
    });
    backToList();
    await refetch();
  };

  const openSignRequest = async (request: SignRequestSummary) => {
    const version = ++openVersion.current;
    try {
      const [detailResult, pdfResult] = await Promise.allSettled([
        apiClient.get<SignRequestDetail>(
          `/api/v1/security/cert-sign/sign-requests/${request.sessionId}`,
          {
            suppressErrorToast: true,
          },
        ),
        apiClient.get(
          `/api/v1/security/cert-sign/sign-requests/${request.sessionId}/document`,
          {
            responseType: "blob",
            suppressErrorToast: true,
          },
        ),
      ]);
      if (version !== openVersion.current) return;
      // Document errors omit the expiry reason; prefer the detail error regardless of response order.
      if (detailResult.status === "rejected") throw detailResult.reason;
      if (pdfResult.status === "rejected") throw pdfResult.reason;
      const detailResponse = detailResult.value;
      const pdfResponse = pdfResult.value;
      const pdfFile = new File(
        [pdfResponse.data],
        detailResponse.data.documentName,
        { type: "application/pdf" },
      );
      const canSign =
        detailResponse.data.canSign === true && !detailResponse.data.finalized;

      // Leaving the detail view: stop any in-flight detail refresh from applying.
      openDetailSessionIdRef.current = null;
      openRequestSessionIdRef.current = request.sessionId;
      // Fetched side by side, so the document may be older than the detail says.
      shownDocumentStage.current = null;
      // Seed the viewer with the document immediately; the request panel enriches
      // the overlay with interactive placement props once it mounts.
      setOverlay({
        file: pdfFile,
        readOnlySignaturePreviews: getSubmittedSignaturePreviews(
          detailResponse.data,
        ),
      });
      setRequestData({
        signRequest: detailResponse.data,
        onOpenFiles,
        pdfFile,
        onSign: (certData: FormData) => handleSign(request.sessionId, certData),
        onDecline: () => handleDecline(request.sessionId),
        onRefresh: () => refreshSignRequest(request.sessionId),
        onBack: backToList,
        canSign,
      });
      setView("request");
      acknowledgeRequest(
        accountId,
        detailResponse.data,
        ownedSessionsRef.current,
      );
    } catch (error) {
      if (version !== openVersion.current) return;
      const accessExpired = await isParticipantAccessExpired(error);
      if (version !== openVersion.current) return;
      if (accessExpired) {
        markSigningItemSeen(accountId, { ...request, kind: "request" });
        void refetch();
      }
      console.error(
        "Failed to load sign request:",
        error instanceof Error ? error.message : error,
      );
      alert({
        alertType: "error",
        title: t("common.error"),
        body: accessExpired
          ? t(
              "signRequest.accessExpired",
              "Your access to this signing request has expired. Ask the sender for a new request.",
            )
          : t("signRequest.fetchFailed", "Failed to load sign request"),
        expandable: false,
        durationMs: 3000,
      });
    }
  };

  const openSession = async (session: SessionSummary) => {
    const version = ++openVersion.current;
    try {
      const detailResponse = await apiClient.get<SessionDetail>(
        `/api/v1/security/cert-sign/sessions/${session.sessionId}`,
      );
      let pdfFile: File | null = null;
      if (isProcessed(detailResponse.data)) {
        try {
          const pdfResponse = await apiClient.get(
            `/api/v1/security/cert-sign/sessions/${session.sessionId}/signed-pdf`,
            {
              responseType: "blob",
            },
          );
          pdfFile = new File([pdfResponse.data], session.documentName, {
            type: "application/pdf",
          });
        } catch (pdfError) {
          if (version !== openVersion.current) return;
          if (isAxiosError(pdfError) && pdfError.response?.status === 404) {
            alert({
              alertType: "warning",
              title: t("certSign.sessions.pdfNotReady", "PDF Not Ready"),
              body: t(
                "certSign.sessions.pdfNotReadyDesc",
                "The signed PDF is being generated. Please try again in a moment.",
              ),
              expandable: false,
              durationMs: 3000,
            });
            return;
          }
          throw pdfError;
        }
      } else {
        try {
          const pdfResponse = await apiClient.get(
            `/api/v1/security/cert-sign/sessions/${session.sessionId}/pdf`,
            {
              responseType: "blob",
            },
          );
          pdfFile = new File([pdfResponse.data], session.documentName, {
            type: "application/pdf",
          });
        } catch (_error) {
          pdfFile = null;
        }
      }

      if (version !== openVersion.current) return;
      acknowledgeSession(
        accountId,
        detailResponse.data,
        signRequests.find((request) => request.sessionId === session.sessionId),
      );
      openDetailSessionIdRef.current = session.sessionId;
      shownDocumentStage.current = pdfFile
        ? documentStage(detailResponse.data)
        : null;
      openRequestSessionIdRef.current = null;
      setOverlay({
        file: pdfFile,
        signaturePreviews: getSubmittedSignaturePreviews(detailResponse.data),
        signaturePreviewsReadOnly: true,
      });
      setDetailData({
        session: detailResponse.data,
        pdfFile,
        onFinalize: (withoutDevices?: boolean) =>
          handleFinalize(
            session.sessionId,
            session.documentName,
            withoutDevices,
          ),
        onLoadSignedPdf: () =>
          handleLoadSignedPdf(session.sessionId, session.documentName),
        onAddParticipants: (userIds: number[], defaultReason?: string) =>
          handleAddParticipants(session.sessionId, userIds, defaultReason),
        onRemoveParticipant: (participantId: number) =>
          handleRemoveParticipant(session.sessionId, participantId),
        onDelete: () => handleDeleteSession(session.sessionId),
        onBack: backToList,
        onRefresh: () => handleRefreshSession(session.sessionId),
      });
      setView("detail");
    } catch (error) {
      if (version !== openVersion.current) return;
      console.error(
        "Failed to load session:",
        error instanceof Error ? error.message : error,
      );
      alert({
        alertType: "error",
        title: t("common.error"),
        body: t(
          "certSign.sessions.fetchFailed",
          "Failed to load session details",
        ),
        expandable: false,
        durationMs: 3000,
      });
    }
  };

  const createSession = async (
    signatureSettings: SessionStampSettings,
    selectedUserIds: number[],
    dueDate: string,
    document?: StirlingFile,
  ): Promise<boolean> => {
    const selectedFile =
      document ?? (selectedFiles.length === 1 ? selectedFiles[0] : null);
    if (selectedUserIds.length === 0 || !selectedFile) {
      return false;
    }
    setCreating(true);
    try {
      const stirlingFile = await fileStorage.getStirlingFile(
        selectedFile.fileId,
      );
      if (!stirlingFile) throw new Error("File not found");

      const formData = new FormData();
      formData.append("file", stirlingFile, selectedFile.name);
      formData.append("workflowType", "SIGNING");
      formData.append("documentName", selectedFile.name);
      selectedUserIds.forEach((userId, index) => {
        formData.append(`participantUserIds[${index}]`, userId.toString());
      });
      if (dueDate) formData.append("dueDate", dueDate);
      formData.append("notifyOnCreate", "true");
      const workflowMetadata = buildWorkflowMetadata(signatureSettings);
      if (Object.keys(workflowMetadata).length > 0) {
        formData.append("workflowMetadata", JSON.stringify(workflowMetadata));
      }

      await apiClient.post("/api/v1/security/cert-sign/sessions", formData);
      alert({
        alertType: "success",
        title: t("success"),
        body: t("signSession.created", "Signing request sent"),
        expandable: false,
        durationMs: 2500,
      });
      await refetch();
      return true;
    } catch (error) {
      console.error(
        "Failed to create session:",
        error instanceof Error ? error.message : error,
      );
      alert({
        alertType: "error",
        title: t("common.error"),
        body: t("signSession.createFailed", "Failed to create signing request"),
        expandable: false,
        durationMs: 3000,
      });
      return false;
    } finally {
      setCreating(false);
    }
  };

  const ownRequest = signRequests.find(
    (request) => request.sessionId === detailData?.session.sessionId,
  );
  const canSignOwnSession =
    !detailData?.session.finalized &&
    detailData?.session.participants.some(
      (participant) =>
        String(participant.userId) === String(accountId) &&
        ["PENDING", "NOTIFIED", "VIEWED"].includes(participant.status),
    );
  const ownedSession = mySessions.find(
    (session) => session.sessionId === requestData?.signRequest.sessionId,
  );

  return {
    signRequests,
    mySessions,
    loading,
    creating,
    refetch,
    createSession,
    openSignRequest,
    openSession,
    view,
    detailData: detailData
      ? {
          ...detailData,
          onOpenMyRequest:
            canSignOwnSession &&
            ownRequest &&
            needsSignature({ ...ownRequest, kind: "request" })
              ? () => void openSignRequest(ownRequest)
              : undefined,
        }
      : null,
    requestData: requestData
      ? {
          ...requestData,
          onManageSession: ownedSession
            ? () => void openSession(ownedSession)
            : undefined,
        }
      : null,
    backToList,
  };
}
