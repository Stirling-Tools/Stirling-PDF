package stirling.software.proprietary.workflow.controller;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.RestQuery;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import jakarta.enterprise.event.Event;
import jakarta.transaction.Transactional;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.web.ContentDisposition;
import stirling.software.common.web.HttpHeaders;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ResponseStatusException;
import stirling.software.proprietary.workflow.dto.CertificateInfo;
import stirling.software.proprietary.workflow.dto.CertificateValidationResponse;
import stirling.software.proprietary.workflow.dto.ParticipantResponse;
import stirling.software.proprietary.workflow.dto.SignatureSubmissionRequest;
import stirling.software.proprietary.workflow.dto.WetSignatureMetadata;
import stirling.software.proprietary.workflow.dto.WorkflowSessionResponse;
import stirling.software.proprietary.workflow.model.ParticipantStatus;
import stirling.software.proprietary.workflow.model.WorkflowParticipant;
import stirling.software.proprietary.workflow.model.WorkflowSession;
import stirling.software.proprietary.workflow.notification.SigningResponseEvent;
import stirling.software.proprietary.workflow.repository.WorkflowParticipantRepository;
import stirling.software.proprietary.workflow.service.CertificateSubmissionValidator;
import stirling.software.proprietary.workflow.service.MetadataEncryptionService;
import stirling.software.proprietary.workflow.service.WorkflowSessionService;
import stirling.software.proprietary.workflow.util.WorkflowMapper;

import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/**
 * REST controller for workflow participant actions. Handles participant-facing operations like
 * viewing sessions, submitting signatures, and updating participant status.
 *
 * <p>Access is controlled via share tokens, not requiring authentication.
 */
@Slf4j
@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/workflow/participant")
@Tag(name = "Workflow Participant", description = "Participant Action APIs")
@RequiredArgsConstructor
public class WorkflowParticipantController {

    private final WorkflowSessionService workflowSessionService;
    private final WorkflowParticipantRepository participantRepository;
    private final ObjectMapper objectMapper;
    private final MetadataEncryptionService metadataEncryptionService;
    private final CertificateSubmissionValidator certificateSubmissionValidator;
    private final Event<Object> eventPublisher;

    private static final DateTimeFormatter ISO_UTC =
            DateTimeFormatter.ISO_INSTANT.withZone(ZoneOffset.UTC);

    @Operation(
            summary = "Get workflow session details by participant token",
            description = "Allows participants to view session details using their share token")
    @GET
    @Path("/session")
    @Produces(MediaType.APPLICATION_JSON_VALUE)
    @Transactional
    public ResponseEntity<WorkflowSessionResponse> getSessionByToken(
            @NotNull @NotBlank @RestQuery String token) {

        workflowSessionService.ensureSigningEnabled();

        WorkflowParticipant participant = workflowSessionService.lockParticipantByToken(token);

        // Check if participant is expired
        if (participant.isExpired()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Participant access expired");
        }

        // Mark as viewed if not already
        if (participant.getWorkflowSession().isActive()
                && (participant.getStatus() == ParticipantStatus.PENDING
                        || participant.getStatus() == ParticipantStatus.NOTIFIED)) {
            workflowSessionService.updateParticipantStatus(
                    participant.getId(), ParticipantStatus.VIEWED);
        }

        WorkflowSession session = participant.getWorkflowSession();
        // Strip peer share tokens — a single participant token must not enumerate peer bearer
        // tokens (GHSA-qgg6-mxw4-xg62).
        return ResponseEntity.ok(WorkflowMapper.toResponse(session, null, false));
    }

    @Operation(
            summary = "Get participant details by token",
            description = "Returns participant-specific information")
    @GET
    @Path("/details")
    @Produces(MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ParticipantResponse> getParticipantDetails(
            @NotNull @NotBlank @RestQuery String token) {

        workflowSessionService.ensureSigningEnabled();

        WorkflowParticipant participant =
                participantRepository
                        .findByShareToken(token)
                        .orElseThrow(
                                () ->
                                        new ResponseStatusException(
                                                HttpStatus.FORBIDDEN,
                                                "Invalid or expired participant token"));

        return ResponseEntity.ok(WorkflowMapper.toParticipantResponse(participant, false));
    }

    @Operation(
            summary = "Submit signature (wet signature and/or certificate)",
            description =
                    "Participants submit their signature data and certificate information for signing")
    @POST
    @Path("/submit-signature")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @Produces(MediaType.APPLICATION_JSON_VALUE)
    @Transactional
    public ResponseEntity<ParticipantResponse> submitSignature(
            @BeanParam SignatureSubmissionRequest request) {

        workflowSessionService.ensureSigningEnabled();

        if (request.getParticipantToken() == null || request.getParticipantToken().isBlank()) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "Participant token is required");
        }

        WorkflowParticipant participant =
                workflowSessionService.lockParticipantByToken(request.getParticipantToken());

        workflowSessionService.ensureParticipantCanRespond(participant);
        workflowSessionService.ensureCertificateTypeAllowed(request.getCertType());
        workflowSessionService.ensureCertificateFilesPresent(
                request.getCertType(),
                request.getP12File(),
                request.getJksFile(),
                request.getPrivateKeyFile(),
                request.getCertFile());

        try {
            // Build metadata map with certificate and wet signature data
            Map<String, Object> metadata =
                    buildSubmissionMetadata(request, participant.getWorkflowSession());
            participant.setParticipantMetadata(metadata);

            // Update status to SIGNED
            participant.setStatus(ParticipantStatus.SIGNED);
            participant = participantRepository.save(participant);
            eventPublisher.fire(new SigningResponseEvent(participant.getId(), null));

            log.info(
                    "Participant {} submitted signature for session {}",
                    participant.getEmail(),
                    participant.getWorkflowSession().getSessionId());

            return ResponseEntity.ok(WorkflowMapper.toParticipantResponse(participant, false));

        } catch (ResponseStatusException e) {
            throw e;
        } catch (IllegalArgumentException | tools.jackson.core.JacksonException e) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "Invalid signature submission", e);
        } catch (Exception e) {
            log.error("Error submitting signature for participant {}", participant.getEmail(), e);
            throw new ResponseStatusException(
                    HttpStatus.INTERNAL_SERVER_ERROR, "Failed to submit signature", e);
        }
    }

    @Operation(
            summary = "Decline participation",
            description = "Participant declines to sign or participate in the workflow")
    @POST
    @Path("/decline")
    @Produces(MediaType.APPLICATION_JSON_VALUE)
    @Transactional
    public ResponseEntity<ParticipantResponse> declineParticipation(
            @NotNull @NotBlank @RestForm String token, @Size(max = 500) @RestForm String reason) {

        workflowSessionService.ensureSigningEnabled();

        WorkflowParticipant participant = workflowSessionService.lockParticipantByToken(token);

        workflowSessionService.ensureParticipantCanRespond(participant);

        // Update status to DECLINED
        participant.setStatus(ParticipantStatus.DECLINED);

        // Add decline reason to notifications
        if (reason != null && !reason.isBlank()) {
            workflowSessionService.addParticipantNotification(
                    participant.getId(), "Declined: " + reason);
        } else {
            workflowSessionService.addParticipantNotification(
                    participant.getId(), "Declined participation");
        }

        participant = participantRepository.save(participant);
        eventPublisher.fire(new SigningResponseEvent(participant.getId(), reason));

        log.info(
                "Participant {} declined workflow session {}",
                participant.getEmail(),
                participant.getWorkflowSession().getSessionId());

        return ResponseEntity.ok(WorkflowMapper.toParticipantResponse(participant, false));
    }

    @Operation(
            summary = "Get the session PDF",
            description =
                    "Participant downloads the original document, or the signed document once the"
                            + " owner has finalized the session")
    @GET
    @Path("/document")
    @Produces(MediaType.APPLICATION_PDF_VALUE)
    public ResponseEntity<byte[]> getDocument(@NotNull @NotBlank @RestQuery String token) {

        workflowSessionService.ensureSigningEnabled();

        try {
            WorkflowSessionService.ParticipantDocument document =
                    workflowSessionService.getParticipantDocument(token);

            return ResponseEntity.ok()
                    .header(
                            HttpHeaders.CONTENT_DISPOSITION,
                            ContentDisposition.attachment()
                                    .filename(document.filename(), StandardCharsets.UTF_8)
                                    .build()
                                    .toString())
                    .contentType(stirling.software.common.web.MediaType.APPLICATION_PDF)
                    .body(document.content());

        } catch (IOException e) {
            log.error("Error retrieving document for participant", e);
            throw new ResponseStatusException(
                    HttpStatus.INTERNAL_SERVER_ERROR, "Failed to retrieve document", e);
        }
    }

    @Operation(
            summary = "Pre-validate a certificate before submission",
            description =
                    "Validates that the provided certificate is loadable, not expired, and can "
                            + "successfully sign a document. Returns validation details so the "
                            + "participant can confirm the correct certificate before committing.")
    @POST
    @Path("/validate-certificate")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @Produces(MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<CertificateValidationResponse> validateCertificate(
            @NotNull @NotBlank @RestForm String participantToken,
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

        workflowSessionService.ensureSigningEnabled();

        participantRepository
                .findByShareToken(participantToken)
                .filter(p -> !p.isExpired())
                .orElseThrow(
                        () ->
                                new ResponseStatusException(
                                        HttpStatus.FORBIDDEN,
                                        "Invalid or expired participant token"));

        // Require a file for non-SERVER/non-USER_CERT types — this is a request error, not a
        // validation failure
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
                // SERVER type — nothing to validate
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
            // Validation failure — return 200 with valid:false so the frontend can display inline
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

    /**
     * Builds metadata map from signature submission request. Includes certificate submission and
     * wet signature data.
     */
    private Map<String, Object> buildSubmissionMetadata(
            SignatureSubmissionRequest request, WorkflowSession session) throws IOException {
        Map<String, Object> metadata = new HashMap<>();

        // Validate certificate before storing — throws 400 if invalid, expired, or wrong password
        if (request.getCertType() != null && !"SERVER".equalsIgnoreCase(request.getCertType())) {
            byte[] keystoreBytes = null;
            if (request.getP12File() != null && !request.getP12File().isEmpty()) {
                keystoreBytes = request.getP12File().getBytes();
            } else if (request.getJksFile() != null && !request.getJksFile().isEmpty()) {
                keystoreBytes = request.getJksFile().getBytes();
            }
            if (keystoreBytes != null) {
                certificateSubmissionValidator.validateAndExtractInfo(
                        keystoreBytes, request.getCertType(), request.getPassword());
            }
        }

        // Add certificate submission if provided
        if (request.getCertType() != null) {
            Map<String, Object> certSubmission = new HashMap<>();
            certSubmission.put("certType", request.getCertType());
            certSubmission.put(
                    "password", metadataEncryptionService.encrypt(request.getPassword()));
            certSubmission.put("showSignature", request.getShowSignature());
            certSubmission.put("pageNumber", request.getPageNumber());
            certSubmission.put("location", request.getLocation());
            certSubmission.put("reason", request.getReason());
            certSubmission.put("showLogo", request.getShowLogo());

            // Store the certificate keystores encrypted at rest.
            if (request.getP12File() != null && !request.getP12File().isEmpty()) {
                certSubmission.put(
                        "p12Keystore",
                        metadataEncryptionService.encryptBytes(request.getP12File().getBytes()));
            }
            if (request.getJksFile() != null && !request.getJksFile().isEmpty()) {
                certSubmission.put(
                        "jksKeystore",
                        metadataEncryptionService.encryptBytes(request.getJksFile().getBytes()));
            }
            if ("PEM".equalsIgnoreCase(request.getCertType())) {
                byte[] keystore =
                        workflowSessionService.buildPkcs12FromPem(
                                request.getPrivateKeyFile(),
                                request.getCertFile(),
                                request.getPassword());
                certificateSubmissionValidator.validateAndExtractInfo(
                        keystore, "PKCS12", request.getPassword());
                certSubmission.put("certType", "PKCS12");
                certSubmission.put("p12Keystore", metadataEncryptionService.encryptBytes(keystore));
            }

            metadata.put("certificateSubmission", certSubmission);
        }

        // Add wet signatures data if provided - parse once and store as List directly
        if (request.getWetSignaturesData() != null && !request.getWetSignaturesData().isBlank()) {
            if (request.getWetSignaturesData().length() > 5 * 1024 * 1024) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST, "Wet signatures data exceeds maximum allowed size");
            }
            List<WetSignatureMetadata> wetSigs =
                    objectMapper.readValue(
                            request.getWetSignaturesData(),
                            new TypeReference<List<WetSignatureMetadata>>() {});
            if (wetSigs == null
                    || wetSigs.size() > WetSignatureMetadata.MAX_SIGNATURES_PER_PARTICIPANT) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST, "Too many wet signatures submitted");
            }
            for (WetSignatureMetadata signature : wetSigs) {
                if (signature == null)
                    throw new ResponseStatusException(
                            HttpStatus.BAD_REQUEST, "Wet signature is required");
                try {
                    signature.validate();
                } catch (IllegalArgumentException e) {
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage(), e);
                }
            }
            workflowSessionService.validateWetSignatures(session, wetSigs);
            metadata.put("wetSignatures", wetSigs);
        }

        return metadata;
    }
}
