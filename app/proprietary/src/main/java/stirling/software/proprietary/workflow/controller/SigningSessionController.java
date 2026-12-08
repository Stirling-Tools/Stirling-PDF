package stirling.software.proprietary.workflow.controller;

import java.io.IOException;
import java.security.Principal;
import java.util.List;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.annotations.media.Content;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.eclipse.microprofile.openapi.annotations.responses.APIResponse;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.RestPath;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.common.security.PreAuthorize;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ResponseStatusException;
import stirling.software.proprietary.data.ReadOnlyTransactional;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.workflow.dto.CertificateInfo;
import stirling.software.proprietary.workflow.dto.CertificateValidationResponse;
import stirling.software.proprietary.workflow.dto.ParticipantRequest;
import stirling.software.proprietary.workflow.dto.SignRequestSummaryDTO;
import stirling.software.proprietary.workflow.dto.WorkflowCreationRequest;
import stirling.software.proprietary.workflow.model.WorkflowSession;
import stirling.software.proprietary.workflow.service.CertificateSubmissionValidator;
import stirling.software.proprietary.workflow.service.SigningSessionFinalizationService;
import stirling.software.proprietary.workflow.service.WorkflowSessionService;

import tools.jackson.databind.ObjectMapper;

@Slf4j
@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/security")
@PreAuthorize("@principalPolicy.isHumanUser(authentication)")
@Tag(
        name = "Signing Sessions",
        description = "Signing session lifecycle and participant management")
@RequiredArgsConstructor
public class SigningSessionController {

    private final WorkflowSessionService workflowSessionService;
    private final UserService userService;
    private final SigningSessionFinalizationService signingSessionFinalizationService;
    private final CertificateSubmissionValidator certificateSubmissionValidator;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @Operation(summary = "List all signing sessions for current user")
    @ReadOnlyTransactional
    @GET
    @Path("/cert-sign/sessions")
    public ResponseEntity<?> listSessions() {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        workflowSessionService.ensureSigningEnabled();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("Authentication required");
        }
        try {
            User user = getCurrentUser(principal);
            List<stirling.software.proprietary.workflow.model.WorkflowSession> sessions =
                    workflowSessionService.listUserSessions(user);
            List<stirling.software.proprietary.workflow.dto.WorkflowSessionResponse> responses =
                    sessions.stream()
                            .map(
                                    stirling.software.proprietary.workflow.util.WorkflowMapper
                                            ::toResponse)
                            .toList();
            return ResponseEntity.ok(responses);
        } catch (Exception e) {
            log.error("Error listing sessions for user {}", principal.getName(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body("Error listing sessions");
        }
    }

    @POST
    @Path("/cert-sign/sessions")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @Produces(MediaType.APPLICATION_JSON_VALUE)
    @Operation(
            summary = "Create a shared signing session",
            description =
                    "Starts a collaboration session, distributes share links, and optionally notifies"
                            + " participants.")
    public ResponseEntity<?> createSession(
            @NotNull @RestForm("file") FileUpload fileUpload,
            @BeanParam WorkflowCreationRequest request)
            throws Exception {
        MultipartFile file = MultipartFiles.of(fileUpload);
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        workflowSessionService.ensureSigningEnabled();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("Authentication required");
        }

        try {
            User owner = getCurrentUser(principal);
            WorkflowSession session = workflowSessionService.createSession(owner, file, request);
            return ResponseEntity.ok(
                    stirling.software.proprietary.workflow.util.WorkflowMapper.toResponse(session));
        } catch (Exception e) {
            log.error("Error creating signing session", e);
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(e.getMessage());
        }
    }

    @Operation(summary = "Fetch signing session details")
    @ReadOnlyTransactional
    @GET
    @Path("/cert-sign/sessions/{sessionId}")
    public ResponseEntity<?> getSession(@NotBlank @RestPath String sessionId) {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        workflowSessionService.ensureSigningEnabled();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("Authentication required");
        }
        try {
            User owner = getCurrentUser(principal);
            WorkflowSession session = workflowSessionService.getSessionForOwner(sessionId, owner);
            // Include wet signatures in response for owner preview
            return ResponseEntity.ok(
                    stirling.software.proprietary.workflow.util.WorkflowMapper.toResponse(
                            session, objectMapper));
        } catch (Exception e) {
            log.error("Error fetching session {}", sessionId, e);
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body("Access denied or session not found");
        }
    }

    @Operation(summary = "Delete a signing session")
    @DELETE
    @Path("/cert-sign/sessions/{sessionId}")
    public ResponseEntity<?> deleteSession(@NotBlank @RestPath String sessionId) {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        workflowSessionService.ensureSigningEnabled();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("Authentication required");
        }
        try {
            User owner = getCurrentUser(principal);
            workflowSessionService.deleteSession(sessionId, owner);
            return ResponseEntity.noContent().build();
        } catch (ResponseStatusException e) {
            return ResponseEntity.status(e.getStatusCode()).body(e.getReason());
        } catch (Exception e) {
            log.error("Error deleting session {}", sessionId, e);
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body("Cannot delete session: " + e.getMessage());
        }
    }

    @Operation(summary = "Add participants to an existing session")
    @POST
    @Path("/cert-sign/sessions/{sessionId}/participants")
    public ResponseEntity<?> addParticipants(
            @NotBlank @RestPath String sessionId, List<ParticipantRequest> participants) {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        workflowSessionService.ensureSigningEnabled();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("Authentication required");
        }
        try {
            User owner = getCurrentUser(principal);
            workflowSessionService.addParticipants(sessionId, participants, owner);
            WorkflowSession session =
                    workflowSessionService.getSessionWithParticipantsForOwner(sessionId, owner);
            return ResponseEntity.ok(
                    stirling.software.proprietary.workflow.util.WorkflowMapper.toResponse(session));
        } catch (ResponseStatusException e) {
            throw e;
        } catch (Exception e) {
            log.error("Error adding participants to session {}", sessionId, e);
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body("Cannot add participants: " + e.getMessage());
        }
    }

    @Operation(summary = "Remove a participant from a session")
    @DELETE
    @Path("/cert-sign/sessions/{sessionId}/participants/{participantId}")
    public ResponseEntity<?> removeParticipant(
            @NotBlank @RestPath String sessionId, @RestPath Long participantId) {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        workflowSessionService.ensureSigningEnabled();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("Authentication required");
        }
        try {
            User owner = getCurrentUser(principal);
            workflowSessionService.removeParticipant(sessionId, participantId, owner);
            return ResponseEntity.noContent().build();
        } catch (Exception e) {
            log.error("Error removing participant {} from session {}", participantId, sessionId, e);
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body("Cannot remove participant: " + e.getMessage());
        }
    }

    @Operation(summary = "Get session PDF for participant view")
    @GET
    @Path("/cert-sign/sessions/{sessionId}/pdf")
    public ResponseEntity<byte[]> getSessionPdf(@NotBlank @RestPath String sessionId) {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        workflowSessionService.ensureSigningEnabled();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        try {
            User owner = getCurrentUser(principal);
            workflowSessionService.getSessionForOwner(sessionId, owner);
            byte[] pdfBytes = workflowSessionService.getOriginalFile(sessionId);
            return WebResponseUtils.bytesToWebResponse(pdfBytes, "document.pdf");
        } catch (Exception e) {
            log.error("Error fetching PDF for session {}", sessionId, e);
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }
    }

    @POST
    @Path("/cert-sign/sessions/{sessionId}/finalize")
    @Operation(
            summary = "Finalize signing session",
            description =
                    "Applies collected wet signatures and digital certificates, then returns the"
                            + " signed document.")
    @StandardPdfResponse
    public ResponseEntity<byte[]> finalizeSession(@NotBlank @RestPath String sessionId)
            throws Exception {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        workflowSessionService.ensureSigningEnabled();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }

        try {
            User owner = getCurrentUser(principal);
            var document = signingSessionFinalizationService.finalizeSession(sessionId, owner);
            return WebResponseUtils.bytesToWebResponse(document.bytes(), document.filename());
        } catch (ResponseStatusException e) {
            throw e;
        } catch (Exception e) {
            log.error("Error finalizing session {}", sessionId, e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).build();
        }
    }

    @Operation(summary = "Get signed PDF from finalized session")
    @GET
    @Path("/cert-sign/sessions/{sessionId}/signed-pdf")
    @StandardPdfResponse
    public ResponseEntity<byte[]> getSignedPdf(@NotBlank @RestPath String sessionId) {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        workflowSessionService.ensureSigningEnabled();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        try {
            User owner = getCurrentUser(principal);
            byte[] signedPdf = workflowSessionService.getProcessedFile(sessionId, owner);
            if (signedPdf == null) {
                return ResponseEntity.status(HttpStatus.NOT_FOUND)
                        .body("Session not finalized".getBytes());
            }
            WorkflowSession session = workflowSessionService.getSessionForOwner(sessionId, owner);
            return WebResponseUtils.bytesToWebResponse(
                    signedPdf, GeneralUtils.generateFilename(session.getDocumentName(), ".pdf"));
        } catch (Exception e) {
            log.error("Error fetching signed PDF for session {}", sessionId, e);
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }
    }

    // ===== SIGN REQUESTS (Participant View) =====

    @Operation(summary = "List sign requests for authenticated user")
    @APIResponse(
            responseCode = "200",
            description = "Participant requests, including finalized, declined and expired access",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_JSON_VALUE,
                            schema =
                                    @Schema(
                                            type = SchemaType.ARRAY,
                                            implementation = SignRequestSummaryDTO.class)))
    @ReadOnlyTransactional
    @GET
    @Path("/cert-sign/sign-requests")
    public ResponseEntity<?> listSignRequests() {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        workflowSessionService.ensureSigningEnabled();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("Authentication required");
        }
        try {
            User user = getCurrentUser(principal);
            return ResponseEntity.ok(workflowSessionService.listSignRequests(user));
        } catch (Exception e) {
            log.error("Error listing sign requests for user {}", principal.getName(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body("Cannot list sign requests: " + e.getMessage());
        }
    }

    @Operation(summary = "Get sign request detail for participant")
    @APIResponse(
            responseCode = "200",
            description = "Participant request with submitted signature previews and progress",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_JSON_VALUE,
                            schema =
                                    @Schema(
                                            implementation =
                                                    stirling.software.proprietary.workflow.dto
                                                            .SignRequestDetailDTO.class)))
    @GET
    @Path("/cert-sign/sign-requests/{sessionId}")
    public ResponseEntity<?> getSignRequestDetail(@NotBlank @RestPath String sessionId) {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        workflowSessionService.ensureSigningEnabled();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("Authentication required");
        }
        try {
            User user = getCurrentUser(principal);
            return ResponseEntity.ok(workflowSessionService.getSignRequestDetail(sessionId, user));
        } catch (Exception e) {
            log.error("Error fetching sign request detail for session {}", sessionId, e);
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body("Access denied or sign request not found: " + e.getMessage());
        }
    }

    @Operation(summary = "Get document for sign request")
    @GET
    @Path("/cert-sign/sign-requests/{sessionId}/document")
    public ResponseEntity<byte[]> getSignRequestDocument(@NotBlank @RestPath String sessionId) {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        workflowSessionService.ensureSigningEnabled();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        try {
            User user = getCurrentUser(principal);
            byte[] document = workflowSessionService.getSignRequestDocument(sessionId, user);
            return WebResponseUtils.bytesToWebResponse(document, "document.pdf");
        } catch (Exception e) {
            log.error("Error fetching document for sign request {}", sessionId, e);
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }
    }

    @Operation(summary = "Sign a document with certificate and optional wet signature")
    @POST
    @Path("/cert-sign/sign-requests/{sessionId}/sign")
    @Consumes({MediaType.MULTIPART_FORM_DATA_VALUE, MediaType.APPLICATION_FORM_URLENCODED_VALUE})
    public ResponseEntity<?> signDocument(
            @NotBlank @RestPath String sessionId,
            @BeanParam stirling.software.proprietary.workflow.dto.SignDocumentRequest request) {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        workflowSessionService.ensureSigningEnabled();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("Authentication required");
        }
        try {
            User user = getCurrentUser(principal);
            workflowSessionService.signDocument(sessionId, user, request);
            return ResponseEntity.noContent().build();
        } catch (ResponseStatusException e) {
            throw e;
        } catch (IllegalArgumentException e) {
            log.error("Invalid sign request for session {}", sessionId, e);
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(e.getMessage());
        } catch (Exception e) {
            log.error("Error signing document for session {}", sessionId, e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body("Cannot sign document: " + e.getMessage());
        }
    }

    @Operation(summary = "Decline a sign request")
    @POST
    @Path("/cert-sign/sign-requests/{sessionId}/decline")
    public ResponseEntity<?> declineSignRequest(@NotBlank @RestPath String sessionId) {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        workflowSessionService.ensureSigningEnabled();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("Authentication required");
        }
        try {
            User user = getCurrentUser(principal);
            workflowSessionService.declineSignRequest(sessionId, user);
            return ResponseEntity.noContent().build();
        } catch (ResponseStatusException e) {
            throw e;
        } catch (Exception e) {
            log.error("Error declining sign request for session {}", sessionId, e);
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body("Cannot decline sign request: " + e.getMessage());
        }
    }

    @Operation(
            summary = "Pre-validate a certificate before signing",
            description =
                    "Validates that the provided certificate is loadable, not expired, and can "
                            + "successfully sign a document. Returns validation details so the "
                            + "user can confirm the correct certificate before committing.")
    @POST
    @Path("/cert-sign/validate-certificate")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @Produces(MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<CertificateValidationResponse> validateCertificate(
            @NotNull @RestForm String certType,
            @RestForm String password,
            @RestForm("p12File") FileUpload p12FileUpload,
            @RestForm("privateKeyFile") FileUpload privateKeyFileUpload,
            @RestForm("certFile") FileUpload certFileUpload,
            @RestForm("jksFile") FileUpload jksFileUpload) {
        MultipartFile p12File = MultipartFiles.of(p12FileUpload);
        MultipartFile privateKeyFile = MultipartFiles.of(privateKeyFileUpload);
        MultipartFile certFile = MultipartFiles.of(certFileUpload);
        MultipartFile jksFile = MultipartFiles.of(jksFileUpload);
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();

        workflowSessionService.ensureSigningEnabled();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }

        if (!"PEM".equalsIgnoreCase(certType)
                && !"SERVER".equalsIgnoreCase(certType)
                && !"USER_CERT".equalsIgnoreCase(certType)
                && (p12File == null || p12File.isEmpty())
                && (jksFile == null || jksFile.isEmpty())) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "No certificate file provided");
        }

        try {
            byte[] keystoreBytes = null;
            if ("PEM".equalsIgnoreCase(certType)) {
                keystoreBytes =
                        workflowSessionService.buildPkcs12FromPem(
                                privateKeyFile, certFile, password);
            } else if (p12File != null && !p12File.isEmpty()) {
                keystoreBytes = p12File.getBytes();
            } else if (jksFile != null && !jksFile.isEmpty()) {
                keystoreBytes = jksFile.getBytes();
            }

            CertificateInfo info =
                    certificateSubmissionValidator.validateAndExtractInfo(
                            keystoreBytes, certType, password);

            if (info == null) {
                return ResponseEntity.ok(
                        new CertificateValidationResponse(
                                true, null, null, null, null, false, null));
            }

            return ResponseEntity.ok(
                    new CertificateValidationResponse(
                            true,
                            info.subjectName(),
                            info.issuerName(),
                            info.notAfter() != null ? info.notAfter().toInstant().toString() : null,
                            info.notBefore() != null
                                    ? info.notBefore().toInstant().toString()
                                    : null,
                            info.selfSigned(),
                            null));

        } catch (ResponseStatusException e) {
            return ResponseEntity.ok(
                    new CertificateValidationResponse(
                            false, null, null, null, null, false, e.getReason()));
        } catch (IOException e) {
            log.error("Error reading certificate file during pre-validation", e);
            return ResponseEntity.ok(
                    new CertificateValidationResponse(
                            false,
                            null,
                            null,
                            null,
                            null,
                            false,
                            "Failed to read certificate file"));
        }
    }

    // ===== HELPER METHODS =====

    private User getCurrentUser(Principal principal) {
        return userService
                .findByUsernameIgnoreCase(principal.getName())
                .orElseThrow(
                        () -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Unauthorized"));
    }
}
