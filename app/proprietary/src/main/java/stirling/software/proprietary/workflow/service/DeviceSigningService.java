package stirling.software.proprietary.workflow.service;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.service.PdfSigningService;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.workflow.dto.DeviceSignatureState;
import stirling.software.proprietary.workflow.dto.SignDocumentRequest;
import stirling.software.proprietary.workflow.model.WorkflowParticipant;
import stirling.software.proprietary.workflow.model.WorkflowSession;
import stirling.software.proprietary.workflow.repository.WorkflowParticipantRepository;

/**
 * Signatures whose key stays on a participant's device: the server stamps and reserves the
 * signature, the device signs its byte range, and only a CMS that verifies is written in.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class DeviceSigningService {

    public static final String CERT_TYPE = "DEVICE";
    static final String PENDING_KEY = "deviceSigners";
    static final String PREPARED_KEY = "devicePrepared";
    static final String OMITTED_KEY = "omittedDeviceSigners";
    private static final Set<String> DEVICE_SOURCES =
            Set.of("WINDOWS_STORE", "MACOS_KEYCHAIN", "PKCS11");

    private final WorkflowSessionService workflowSessionService;
    private final WorkflowParticipantRepository participantRepository;
    private final PdfSigningService pdfSigningService;
    private final SigningAppearanceService signingAppearanceService;
    private final SigningFinalizationService signingFinalizationService;

    /** What a participant declares for a device key; nothing secret is kept. */
    public static Map<String, Object> submission(SignDocumentRequest request) {
        if (request.getDeviceCertType() == null
                || !DEVICE_SOURCES.contains(request.getDeviceCertType())) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "Choose a certificate held on your device");
        }
        X509Certificate certificate = certificateOf(request.getDeviceCertificate());
        try {
            certificate.checkValidity();
        } catch (CertificateException e) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "The certificate on your device is not valid today");
        }
        Map<String, Object> submission = new HashMap<>();
        submission.put("certType", CERT_TYPE);
        submission.put("deviceCertType", request.getDeviceCertType());
        submission.put("alias", request.getAlias());
        submission.put("pkcs11LibraryPath", request.getPkcs11LibraryPath());
        submission.put("pkcs11Slot", request.getPkcs11Slot());
        submission.put("requireToken", Boolean.TRUE.equals(request.getRequireToken()));
        submission.put("certificate", request.getDeviceCertificate());
        submission.put("reason", request.getReason());
        submission.put("location", request.getLocation());
        submission.values().removeIf(Objects::isNull);
        return submission;
    }

    public static boolean isDevice(Map<?, ?> certificateSubmission) {
        return certificateSubmission != null
                && CERT_TYPE.equals(certificateSubmission.get("certType"));
    }

    /** Records that a finalization left this participant's signature to their device. */
    static void awaitDevice(WorkflowSession session, Long participantId, int slot) {
        Map<String, Object> metadata = new HashMap<>(session.getWorkflowMetadata());
        List<Map<String, Object>> pending = new ArrayList<>(pendingOf(metadata));
        pending.add(Map.of("participantId", participantId, "slot", slot));
        metadata.put(PENDING_KEY, pending);
        session.setWorkflowMetadata(metadata);
    }

    /** Participants whose device signature the session still waits for. */
    public static List<Long> pendingIds(WorkflowSession session) {
        return pendingOf(session.getWorkflowMetadata()).stream()
                .map(entry -> ((Number) entry.get("participantId")).longValue())
                .toList();
    }

    public static boolean awaiting(WorkflowSession session) {
        return !pendingIds(session).isEmpty();
    }

    /** Whether the owner closed the session without this participant's device signature. */
    public static boolean omitted(WorkflowSession session, WorkflowParticipant participant) {
        Map<String, Object> metadata = session.getWorkflowMetadata();
        return participant.getId() != null
                && metadata != null
                && metadata.get(OMITTED_KEY) instanceof List<?> list
                && list.stream().anyMatch(id -> ((Number) id).longValue() == participant.getId());
    }

    /** How far a participant's device signature is; null when they sign without a device. */
    public static DeviceSignatureState stateOf(
            WorkflowSession session, WorkflowParticipant participant) {
        if (omitted(session, participant)) {
            return DeviceSignatureState.OMITTED;
        }
        if (awaiting(session)) {
            return pendingIds(session).contains(participant.getId())
                    ? DeviceSignatureState.PENDING
                    : null;
        }
        return !session.isFinalized() && declaresDevice(participant)
                ? DeviceSignatureState.DECLARED
                : null;
    }

    /** Whether the participant submitted a certificate on their own device. */
    static boolean declaresDevice(WorkflowParticipant participant) {
        Map<String, Object> metadata = participant.getParticipantMetadata();
        return metadata != null
                && metadata.get("certificateSubmission") instanceof Map<?, ?> submission
                && isDevice(submission);
    }

    /** The device key a waiting participant chose, for their own signing call; else null. */
    public static Map<String, Object> deviceKeyFor(
            WorkflowSession session, WorkflowParticipant participant) {
        if (!pendingIds(session).contains(participant.getId())) {
            return null;
        }
        Map<String, Object> submission = submissionOf(participant);
        Map<String, Object> key = new HashMap<>();
        for (String field :
                List.of(
                        "deviceCertType",
                        "alias",
                        "pkcs11LibraryPath",
                        "pkcs11Slot",
                        "requireToken")) {
            if (submission.get(field) != null) {
                key.put(field, submission.get(field));
            }
        }
        key.put("sha256", sha256(certificateOf((String) submission.get("certificate"))));
        return key;
    }

    /** Stamps the participant's signature on the current document and leaves its value empty. */
    @Transactional
    public byte[] prepare(String sessionId, User user) throws Exception {
        WorkflowSession session = workflowSessionService.lockSession(sessionId);
        WorkflowParticipant participant = waitingParticipant(session, user);
        Map<String, Object> submission = submissionOf(participant);
        byte[] base = workflowSessionService.readProcessedFile(session);
        byte[] prepared =
                pdfSigningService.prepareDeviceSignature(
                        base,
                        certificateOf((String) submission.get("certificate")),
                        signingAppearanceService.appearanceFor(
                                SigningAppearanceService.SessionStamp.of(session),
                                participant,
                                reasonOf(participant, submission),
                                (String) submission.getOrDefault("location", ""),
                                slotOf(session, participant)));
        Map<String, Object> metadata = new HashMap<>(participant.getParticipantMetadata());
        metadata.put(PREPARED_KEY, Map.of("base", sha256(base), "prepared", sha256(prepared)));
        participant.setParticipantMetadata(metadata);
        participantRepository.save(participant);
        return prepared;
    }

    /**
     * Writes the device's CMS into the document prepared for this participant. Returns true once
     * the last device signature is in and the session is final.
     */
    @Transactional
    public boolean complete(String sessionId, User user, byte[] prepared, byte[] cms)
            throws Exception {
        WorkflowSession session = workflowSessionService.lockSession(sessionId);
        WorkflowParticipant participant = waitingParticipant(session, user);
        Map<String, Object> metadata = new HashMap<>(participant.getParticipantMetadata());
        if (!(metadata.get(PREPARED_KEY) instanceof Map<?, ?> expected)
                || !sha256(prepared).equals(expected.get("prepared"))) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT, "Prepare the document again before signing it");
        }
        if (!sha256(workflowSessionService.readProcessedFile(session))
                .equals(expected.get("base"))) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    "Someone else signed in the meantime; prepare the document again");
        }
        byte[] signed;
        try {
            signed =
                    pdfSigningService.embedDeviceSignature(
                            prepared,
                            cms,
                            certificateOf((String) submissionOf(participant).get("certificate")));
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage(), e);
        }
        workflowSessionService.replaceProcessedFile(session, signed);
        metadata.remove(PREPARED_KEY);
        participant.setParticipantMetadata(metadata);
        participantRepository.save(participant);
        stopAwaiting(session, participant.getId());
        if (awaiting(session)) {
            return false;
        }
        close(session);
        return true;
    }

    /** Finalizes without the device signatures still outstanding. */
    @Transactional
    public byte[] finishWithout(String sessionId, User owner) throws IOException {
        WorkflowSession session =
                workflowSessionService.lockActiveSessionForOwner(sessionId, owner);
        if (!awaiting(session)) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT, "This session is not waiting for device signatures");
        }
        List<Long> omitted = pendingIds(session);
        for (Long participantId : omitted) {
            stopAwaiting(session, participantId);
        }
        Map<String, Object> metadata = new HashMap<>(session.getWorkflowMetadata());
        metadata.put(OMITTED_KEY, omitted);
        session.setWorkflowMetadata(metadata);
        close(session);
        return workflowSessionService.readProcessedFile(session);
    }

    private void close(WorkflowSession session) {
        signingFinalizationService.clearSensitiveMetadata(session);
        workflowSessionService.finalizeSession(session.getSessionId(), session.getOwner());
    }

    private static void stopAwaiting(WorkflowSession session, Long participantId) {
        Map<String, Object> metadata = new HashMap<>(session.getWorkflowMetadata());
        metadata.put(
                PENDING_KEY,
                pendingOf(metadata).stream()
                        .filter(
                                entry ->
                                        ((Number) entry.get("participantId")).longValue()
                                                != participantId)
                        .toList());
        session.setWorkflowMetadata(metadata);
    }

    private WorkflowParticipant waitingParticipant(WorkflowSession session, User user) {
        WorkflowParticipant participant =
                session.getParticipants().stream()
                        .filter(p -> p.getUser() != null && p.getUser().equals(user))
                        .findFirst()
                        .orElseThrow(
                                () ->
                                        new ResponseStatusException(
                                                HttpStatus.FORBIDDEN,
                                                "You are not a participant in this session"));
        workflowSessionService.requireUnexpiredAccess(participant);
        if (!pendingIds(session).contains(participant.getId())) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT, "This session is not waiting for your device signature");
        }
        return participant;
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> pendingOf(Map<String, Object> metadata) {
        return metadata != null && metadata.get(PENDING_KEY) instanceof List<?> list
                ? (List<Map<String, Object>>) list
                : List.of();
    }

    private static int slotOf(WorkflowSession session, WorkflowParticipant participant) {
        return pendingOf(session.getWorkflowMetadata()).stream()
                .filter(
                        entry ->
                                ((Number) entry.get("participantId")).longValue()
                                        == participant.getId())
                .map(entry -> ((Number) entry.get("slot")).intValue())
                .findFirst()
                .orElse(0);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> submissionOf(WorkflowParticipant participant) {
        Map<String, Object> metadata = participant.getParticipantMetadata();
        Object submission = metadata == null ? null : metadata.get("certificateSubmission");
        if (!(submission instanceof Map<?, ?> map) || !isDevice(map)) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT, "No device certificate was submitted");
        }
        return (Map<String, Object>) map;
    }

    private static String reasonOf(
            WorkflowParticipant participant, Map<String, Object> submission) {
        if (submission.get("reason") instanceof String reason && !reason.isBlank()) {
            return reason;
        }
        Object fallback = participant.getParticipantMetadata().get("defaultReason");
        return fallback instanceof String reason ? reason : "Document Signing";
    }

    static X509Certificate certificateOf(String base64) {
        try {
            return (X509Certificate)
                    CertificateFactory.getInstance("X.509")
                            .generateCertificate(
                                    new ByteArrayInputStream(Base64.getDecoder().decode(base64)));
        } catch (CertificateException | IllegalArgumentException | NullPointerException e) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "The device certificate could not be read");
        }
    }

    private static String sha256(byte[] data) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String sha256(X509Certificate certificate) {
        try {
            return sha256(certificate.getEncoded());
        } catch (CertificateException e) {
            throw new IllegalStateException(e);
        }
    }
}
