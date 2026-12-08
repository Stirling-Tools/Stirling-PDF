package stirling.software.proprietary.workflow.service;

import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import lombok.RequiredArgsConstructor;

import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.workflow.model.ParticipantStatus;
import stirling.software.proprietary.workflow.model.WorkflowSession;

/**
 * Publishes the signed document and clears credentials atomically while holding the session lock.
 */
@Service
@RequiredArgsConstructor
public class SigningSessionFinalizationService {
    private final WorkflowSessionService workflowSessionService;
    private final SigningFinalizationService signingFinalizationService;

    /**
     * Requires at least one accepted signature; any failure leaves the session open for retry.
     * Retains the original PDF and its required database reference for session history.
     */
    @Transactional(rollbackFor = Exception.class)
    public FinalizedDocument finalizeSession(String sessionId, User owner) throws Exception {
        WorkflowSession session =
                workflowSessionService.lockActiveSessionForOwner(sessionId, owner);
        if (DeviceSigningService.awaiting(session)) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    "Waiting for signatures on participants' devices; finish without them instead");
        }
        boolean hasSignature = false;
        for (var participant : session.getParticipants()) {
            if (participant.getStatus() == ParticipantStatus.SIGNED) {
                hasSignature = true;
                var metadata = participant.getParticipantMetadata();
                if (metadata != null
                        && metadata.get("certificateSubmission")
                                instanceof java.util.Map<?, ?> submission) {
                    if (!DeviceSigningService.isDevice(submission)) {
                        workflowSessionService.ensureCertificateTypeAllowed(
                                (String) submission.get("certType"));
                    }
                }
            }
        }
        if (!hasSignature) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT, "At least one participant must sign before finalization");
        }
        byte[] original = workflowSessionService.getOriginalFile(sessionId);
        byte[] pdf = signingFinalizationService.finalizeDocument(session, original);
        String filename = session.getDocumentName().replaceFirst("(?i)\\.pdf$", "") + ".pdf";
        workflowSessionService.storeProcessedFile(session, pdf, filename);
        List<Long> devices = DeviceSigningService.pendingIds(session);
        if (devices.isEmpty()) {
            signingFinalizationService.clearSensitiveMetadata(session);
            workflowSessionService.finalizeSession(sessionId, owner);
        } else {
            signingFinalizationService.clearSensitiveMetadata(session, devices);
        }
        return new FinalizedDocument(pdf, filename, devices.size());
    }

    /**
     * The response is returned only after the finalization transaction commits. {@code
     * awaitingDevices} counts signatures still to come from participants' own devices.
     */
    public record FinalizedDocument(byte[] bytes, String filename, int awaitingDevices) {}
}
