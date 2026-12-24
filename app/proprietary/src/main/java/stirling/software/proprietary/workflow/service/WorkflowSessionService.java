package stirling.software.proprietary.workflow.service;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.security.DigestInputStream;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.PrivateKey;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.bouncycastle.asn1.ASN1Encodable;
import org.bouncycastle.asn1.ASN1Integer;
import org.bouncycastle.asn1.ASN1ObjectIdentifier;
import org.bouncycastle.asn1.ASN1Sequence;
import org.bouncycastle.asn1.misc.MiscObjectIdentifiers;
import org.bouncycastle.asn1.misc.ScryptParams;
import org.bouncycastle.asn1.nist.NISTObjectIdentifiers;
import org.bouncycastle.asn1.pkcs.KeyDerivationFunc;
import org.bouncycastle.asn1.pkcs.PBES2Parameters;
import org.bouncycastle.asn1.pkcs.PBKDF2Params;
import org.bouncycastle.asn1.pkcs.PKCSObjectIdentifiers;
import org.bouncycastle.asn1.pkcs.PrivateKeyInfo;
import org.bouncycastle.asn1.x509.AlgorithmIdentifier;
import org.bouncycastle.openssl.PEMDecryptorProvider;
import org.bouncycastle.openssl.PEMEncryptedKeyPair;
import org.bouncycastle.openssl.PEMKeyPair;
import org.bouncycastle.openssl.PEMParser;
import org.bouncycastle.openssl.jcajce.JcaPEMKeyConverter;
import org.bouncycastle.openssl.jcajce.JceOpenSSLPKCS8DecryptorProviderBuilder;
import org.bouncycastle.openssl.jcajce.JcePEMDecryptorProviderBuilder;
import org.bouncycastle.operator.InputDecryptorProvider;
import org.bouncycastle.pkcs.PKCS8EncryptedPrivateKeyInfo;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.LicenseServiceInterface;
import stirling.software.common.util.KeyDerivationLimits;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.storage.crypto.StorageEncryptionErrors;
import stirling.software.proprietary.storage.crypto.StorageKeyRevokedException;
import stirling.software.proprietary.storage.model.FilePurpose;
import stirling.software.proprietary.storage.model.ShareAccessRole;
import stirling.software.proprietary.storage.model.StoredFile;
import stirling.software.proprietary.storage.provider.StorageProvider;
import stirling.software.proprietary.storage.provider.StoredObject;
import stirling.software.proprietary.storage.repository.StoredFileRepository;
import stirling.software.proprietary.workflow.dto.ParticipantRequest;
import stirling.software.proprietary.workflow.dto.SignDocumentRequest;
import stirling.software.proprietary.workflow.dto.StampAppearanceRequest;
import stirling.software.proprietary.workflow.dto.WetSignatureMetadata;
import stirling.software.proprietary.workflow.dto.WorkflowCreationRequest;
import stirling.software.proprietary.workflow.model.ParticipantStatus;
import stirling.software.proprietary.workflow.model.WorkflowParticipant;
import stirling.software.proprietary.workflow.model.WorkflowSession;
import stirling.software.proprietary.workflow.model.WorkflowStatus;
import stirling.software.proprietary.workflow.notification.SigningCompletionEvent;
import stirling.software.proprietary.workflow.notification.SigningInvitationEvent;
import stirling.software.proprietary.workflow.notification.SigningResponseEvent;
import stirling.software.proprietary.workflow.repository.WorkflowParticipantRepository;
import stirling.software.proprietary.workflow.repository.WorkflowSessionRepository;

import tools.jackson.core.JacksonException;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/**
 * Core service for workflow session management. Handles creation, participant management, and
 * lifecycle coordination.
 *
 * <p>Delegates file storage to FileStorageService/StorageProvider and integrates with the file
 * sharing infrastructure.
 */
@Service
@RequiredArgsConstructor
@Slf4j
@Transactional
public class WorkflowSessionService {

    private static final String ORIGINAL_DIGEST_KEY = "originalSha256";
    private static final Set<String> SIGNER_ONLY_METADATA_KEYS =
            Set.of("wetSignatures", "certificateSubmission", DeviceSigningService.PREPARED_KEY);

    private static final Set<ASN1ObjectIdentifier> ALLOWED_PBKDF2_PRFS =
            Set.of(
                    PKCSObjectIdentifiers.id_hmacWithSHA1,
                    PKCSObjectIdentifiers.id_hmacWithSHA224,
                    PKCSObjectIdentifiers.id_hmacWithSHA256,
                    PKCSObjectIdentifiers.id_hmacWithSHA384,
                    PKCSObjectIdentifiers.id_hmacWithSHA512,
                    NISTObjectIdentifiers.id_hmacWithSHA3_224,
                    NISTObjectIdentifiers.id_hmacWithSHA3_256,
                    NISTObjectIdentifiers.id_hmacWithSHA3_384,
                    NISTObjectIdentifiers.id_hmacWithSHA3_512);

    private final WorkflowSessionRepository workflowSessionRepository;
    private final WorkflowParticipantRepository workflowParticipantRepository;
    private final StoredFileRepository storedFileRepository;
    private final UserRepository userRepository;
    private final StorageProvider storageProvider;
    private final ObjectMapper objectMapper;
    private final ApplicationProperties applicationProperties;
    private final MetadataEncryptionService metadataEncryptionService;
    private final CertificateSubmissionValidator certificateSubmissionValidator;
    private final LicenseServiceInterface licenseService;
    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final ApplicationEventPublisher eventPublisher;
    private final SigningAppearanceService signingAppearanceService;
    private final PlatformTransactionManager transactionManager;

    /**
     * Personal account certificates require a paid entitlement; organization certificates do not.
     */
    public void ensureCertificateTypeAllowed(String certType) {
        if ("USER_CERT".equalsIgnoreCase(certType) && !licenseService.isRunningProOrHigher()) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN, "Personal signing certificates require a Pro license");
        }
    }

    /** Rejects incomplete uploaded certificates before a participant is marked as signed. */
    public void ensureCertificateFilesPresent(
            String certType,
            MultipartFile p12File,
            MultipartFile jksFile,
            MultipartFile privateKeyFile,
            MultipartFile certFile) {
        boolean present =
                switch (certType == null ? "" : certType.toUpperCase(Locale.ROOT)) {
                    case "P12", "PKCS12", "PFX" -> p12File != null && !p12File.isEmpty();
                    case "JKS" -> jksFile != null && !jksFile.isEmpty();
                    case "PEM" ->
                            privateKeyFile != null
                                    && !privateKeyFile.isEmpty()
                                    && certFile != null
                                    && !certFile.isEmpty();
                    case "SERVER", "USER_CERT" -> true;
                    default -> false;
                };
        if (!present)
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Select a supported certificate type and provide its required files");
    }

    /** Checks visual marks against the original document before accepting a signing decision. */
    public void validateWetSignatures(
            WorkflowSession session, List<WetSignatureMetadata> signatures) {
        if (signatures == null
                || signatures.size() > WetSignatureMetadata.MAX_SIGNATURES_PER_PARTICIPANT) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "Invalid number of wet signatures");
        }
        if (signatures.isEmpty()) return;
        try {
            for (WetSignatureMetadata signature : signatures) {
                if (signature == null)
                    throw new IllegalArgumentException("Wet signature is required");
                signature.validate();
            }
            try (PDDocument document = pdfDocumentFactory.load(readOriginal(session), true)) {
                if (signatures.stream()
                        .anyMatch(
                                signature -> signature.getPage() >= document.getNumberOfPages())) {
                    throw new IllegalArgumentException("Wet signature page does not exist");
                }
            }
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage(), e);
        } catch (IOException e) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "Cannot read the signing document", e);
        }
    }

    /** Locks a session for the remainder of the caller's transaction. */
    @Transactional(propagation = Propagation.MANDATORY)
    public WorkflowSession lockSession(String sessionId) {
        return workflowSessionRepository
                .findBySessionIdForUpdate(sessionId)
                .orElseThrow(
                        () ->
                                new ResponseStatusException(
                                        HttpStatus.NOT_FOUND, "Workflow session not found"));
    }

    /** Locks an owner's session before checking whether it can still be changed. */
    @Transactional(propagation = Propagation.MANDATORY)
    public WorkflowSession lockActiveSessionForOwner(String sessionId, User owner) {
        WorkflowSession session = lockSession(sessionId);
        if (!session.getOwner().equals(owner)) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN, "Not authorized to access this workflow session");
        }
        requireActiveSession(session);
        return session;
    }

    /**
     * Resolves a token under the same session lock used by authenticated signing and finalization.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public WorkflowParticipant lockParticipantByToken(String token) {
        String sessionId =
                workflowParticipantRepository
                        .findSessionIdByShareToken(token)
                        .orElseThrow(
                                () ->
                                        new ResponseStatusException(
                                                HttpStatus.FORBIDDEN, "Invalid participant token"));
        lockSession(sessionId);
        return workflowParticipantRepository
                .findByShareToken(token)
                .orElseThrow(
                        () ->
                                new ResponseStatusException(
                                        HttpStatus.FORBIDDEN, "Invalid participant token"));
    }

    /** Requires an active session, unexpired editor access, and no previous signing decision. */
    public void ensureParticipantCanRespond(WorkflowParticipant participant) {
        requireActiveSession(participant.getWorkflowSession());
        requireNotAwaitingDevices(participant.getWorkflowSession());
        requireUnexpiredAccess(participant);
        if (participant.getAccessRole() != ShareAccessRole.EDITOR) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN, "Participant does not have signing permission");
        }
        if (participant.hasCompleted()) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT, "Participant has already signed or declined");
        }
    }

    private void requireActiveSession(WorkflowSession session) {
        if (!session.isActive()) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT, "Workflow session is no longer active");
        }
    }

    // Finalization has applied every other signature; changing who signs now would be lost.
    private static void requireNotAwaitingDevices(WorkflowSession session) {
        if (DeviceSigningService.awaiting(session)) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    "This session is being finalized and only waits for device signatures");
        }
    }

    void requireUnexpiredAccess(WorkflowParticipant participant) {
        if (participant.isExpired()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Participant access expired");
        }
    }

    public void ensureSigningEnabled() {
        if (!applicationProperties.getStorage().isEnabled()
                || !applicationProperties.getStorage().getSigning().isEnabled()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Group signing is disabled");
        }
    }

    /**
     * Creates a new workflow session with participants. Stores the original file using
     * StorageProvider. Participants are emailed an invitation once the transaction commits.
     */
    public WorkflowSession createSession(
            User owner, MultipartFile file, WorkflowCreationRequest request) throws IOException {
        log.info(
                "Creating workflow session for user {} with type {}",
                owner.getUsername(),
                request.getWorkflowType());

        // Validate request
        if (file == null || file.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "File is required");
        }

        if (request.getWorkflowType() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Workflow type is required");
        }

        if ((request.getParticipantUserIds() == null || request.getParticipantUserIds().isEmpty())
                && (request.getParticipantEmails() == null
                        || request.getParticipantEmails().isEmpty())) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "At least one participant is required");
        }
        try (PDDocument document = pdfDocumentFactory.load(file, true)) {
            if (document.isEncrypted() || document.getNumberOfPages() == 0) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST, "Upload an unprotected PDF with at least one page");
            }
        } catch (IOException e) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "The document must be a readable, unprotected PDF", e);
        }

        String originalDigest;
        try (InputStream content = file.getInputStream()) {
            originalDigest = sha256Hex(content);
        }
        StoredFile originalFile = storeWorkflowFile(owner, file, FilePurpose.SIGNING_ORIGINAL);

        // Create workflow session
        WorkflowSession session = new WorkflowSession();
        session.setSessionId(UUID.randomUUID().toString());
        session.setOwner(owner);
        session.setWorkflowType(request.getWorkflowType());
        session.setDocumentName(
                request.getDocumentName() != null
                        ? request.getDocumentName()
                        : file.getOriginalFilename());
        session.setOriginalFile(originalFile);
        session.setOwnerEmail(request.getOwnerEmail());
        session.setMessage(request.getMessage());
        session.setDueDate(request.getDueDate());
        session.setStatus(WorkflowStatus.IN_PROGRESS);

        Map<String, Object> workflowMetadata = new HashMap<>();
        if (request.getWorkflowMetadata() != null && !request.getWorkflowMetadata().isBlank()) {
            try {
                @SuppressWarnings("unchecked")
                Map<String, Object> metadataMap =
                        objectMapper.readValue(request.getWorkflowMetadata(), Map.class);
                if (metadataMap != null) {
                    workflowMetadata.putAll(metadataMap);
                }
            } catch (JacksonException e) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST,
                        "Invalid workflowMetadata: must be a valid JSON object");
            }
        }
        // Device-signing state is server-owned, never taken from the creator
        workflowMetadata.remove(DeviceSigningService.PENDING_KEY);
        workflowMetadata.remove(DeviceSigningService.OMITTED_KEY);
        workflowMetadata.put(ORIGINAL_DIGEST_KEY, originalDigest);
        session.setWorkflowMetadata(workflowMetadata);

        // Link file back to session
        originalFile.setWorkflowSession(session);
        originalFile.setPurpose(FilePurpose.SIGNING_ORIGINAL);

        session = workflowSessionRepository.save(session);
        storedFileRepository.save(originalFile);

        // Add participants
        List<ParticipantRequest> participants = new ArrayList<>();

        if (request.getParticipantUserIds() != null) {
            for (Long userId : request.getParticipantUserIds()) {
                ParticipantRequest pr = new ParticipantRequest();
                pr.setUserId(userId);
                pr.setAccessRole(ShareAccessRole.EDITOR);
                participants.add(pr);
            }
        }

        if (request.getParticipantEmails() != null) {
            for (String email : request.getParticipantEmails()) {
                ParticipantRequest pr = new ParticipantRequest();
                pr.setEmail(email);
                pr.setAccessRole(ShareAccessRole.EDITOR);
                participants.add(pr);
            }
        }

        if (!participants.isEmpty()) {
            addParticipantsToSession(session, participants);
        }

        log.info(
                "Created workflow session {} with {} participants",
                session.getSessionId(),
                session.getParticipants().size());
        return session;
    }

    /** Adds participants to a workflow session. */
    private void addParticipantsToSession(
            WorkflowSession session, List<ParticipantRequest> participantRequests) {
        Set<String> identities = new HashSet<>();
        for (WorkflowParticipant existing : session.getParticipants()) {
            identities.add(existing.getEmail().strip().toLowerCase(Locale.ROOT));
        }
        List<WorkflowParticipant> additions = new ArrayList<>();
        List<WorkflowParticipant> invited = new ArrayList<>();
        for (ParticipantRequest request : participantRequests) {
            WorkflowParticipant participant = new WorkflowParticipant();
            participant.setShareToken(UUID.randomUUID().toString());
            participant.setAccessRole(
                    request.getAccessRole() != null
                            ? request.getAccessRole()
                            : ShareAccessRole.EDITOR);
            participant.setExpiresAt(request.getExpiresAt());

            // Parse participant metadata from JSON string to Map
            if (request.getParticipantMetadata() != null
                    && !request.getParticipantMetadata().isBlank()) {
                try {
                    @SuppressWarnings("unchecked")
                    Map<String, Object> metadataMap =
                            objectMapper.readValue(request.getParticipantMetadata(), Map.class);
                    if (metadataMap != null) {
                        metadataMap.keySet().removeAll(SIGNER_ONLY_METADATA_KEYS);
                    }
                    participant.setParticipantMetadata(metadataMap);
                } catch (JacksonException e) {
                    log.warn(
                            "Failed to parse participant metadata for {}, using empty map",
                            request.getEmail(),
                            e);
                    participant.setParticipantMetadata(new HashMap<>());
                }
            }

            // Store defaultReason in participant metadata if provided
            if (request.getDefaultReason() != null && !request.getDefaultReason().isBlank()) {
                Map<String, Object> metadata = participant.getParticipantMetadata();
                if (metadata == null) {
                    metadata = new HashMap<>();
                }
                metadata.put("defaultReason", request.getDefaultReason());
                participant.setParticipantMetadata(metadata);
                log.debug(
                        "Set default reason for participant {}: {}",
                        request.getEmail(),
                        request.getDefaultReason());
            }

            participant.setStatus(ParticipantStatus.PENDING);

            // Set user or email
            if (request.getUserId() != null) {
                User user =
                        userRepository
                                .findById(request.getUserId())
                                .orElseThrow(
                                        () ->
                                                new ResponseStatusException(
                                                        HttpStatus.NOT_FOUND,
                                                        "User not found: " + request.getUserId()));
                participant.setUser(user);
                participant.setEmail(user.getUsername()); // User entity uses username, not email
                participant.setName(user.getUsername());
            } else if (request.getEmail() != null && !request.getEmail().isBlank()) {
                participant.setEmail(request.getEmail().strip());
                participant.setName(
                        request.getName() != null ? request.getName() : request.getEmail());
            } else {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST, "Participant must have either userId or email");
            }

            if (!identities.add(participant.getEmail().strip().toLowerCase(Locale.ROOT))) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST, "Each participant may only be added once");
            }
            additions.add(participant);
            if (request.isSendNotification()) {
                invited.add(participant);
            }
        }
        for (WorkflowParticipant participant : additions) {
            session.addParticipant(participant);
            workflowParticipantRepository.save(participant);
        }
        if (!invited.isEmpty()) {
            eventPublisher.publishEvent(
                    new SigningInvitationEvent(
                            session.getSessionId(),
                            invited.stream().map(WorkflowParticipant::getId).toList()));
        }
    }

    /** Stores a file as part of a workflow using the StorageProvider. */
    private StoredFile storeWorkflowFile(User owner, MultipartFile file, FilePurpose purpose)
            throws IOException {
        // Store file content (storage provider generates the key)
        StoredObject storedObject = storageProvider.store(owner, file);
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(
                    new TransactionSynchronization() {
                        @Override
                        public void afterCompletion(int status) {
                            if (status == STATUS_ROLLED_BACK) {
                                try {
                                    storageProvider.delete(storedObject.getStorageKey());
                                } catch (Exception e) {
                                    log.error(
                                            "Failed to remove rolled-back workflow file {}",
                                            storedObject.getStorageKey());
                                }
                            }
                        }
                    });
        }

        // Create StoredFile entity
        StoredFile storedFile = new StoredFile();
        storedFile.setOwner(owner);
        storedFile.setOriginalFilename(storedObject.getOriginalFilename());
        storedFile.setContentType(storedObject.getContentType());
        storedFile.setSizeBytes(storedObject.getSizeBytes());
        storedFile.setStorageKey(storedObject.getStorageKey());
        storedFile.setEncryptionKeyId(storedObject.getEncryptionKeyId());
        storedFile.setPurpose(purpose);

        return storedFileRepository.save(storedFile);
    }

    /** Retrieves a workflow session by session ID. */
    @Transactional(readOnly = true)
    public WorkflowSession getSession(String sessionId) {
        return workflowSessionRepository
                .findBySessionId(sessionId)
                .orElseThrow(
                        () ->
                                new ResponseStatusException(
                                        HttpStatus.NOT_FOUND,
                                        "Workflow session not found: " + sessionId));
    }

    /** Retrieves a workflow session with authorization check. */
    @Transactional(readOnly = true)
    public WorkflowSession getSessionForOwner(String sessionId, User owner) {
        WorkflowSession session = getSession(sessionId);
        if (!session.getOwner().equals(owner)) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN, "Not authorized to access this workflow session");
        }
        return session;
    }

    /** Retrieves a workflow session with participants eagerly loaded for finalization. */
    @Transactional(readOnly = true)
    public WorkflowSession getSessionWithParticipants(String sessionId) {
        return workflowSessionRepository
                .findBySessionIdWithParticipants(sessionId)
                .orElseThrow(
                        () ->
                                new ResponseStatusException(
                                        HttpStatus.NOT_FOUND,
                                        "Workflow session not found: " + sessionId));
    }

    /** Retrieves a workflow session with participants, with authorization check. */
    @Transactional(readOnly = true)
    public WorkflowSession getSessionWithParticipantsForOwner(String sessionId, User owner) {
        WorkflowSession session = getSessionWithParticipants(sessionId);
        if (!session.getOwner().equals(owner)) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN, "Not authorized to access this workflow session");
        }
        return session;
    }

    /** Lists all workflow sessions owned by a user. */
    @Transactional(readOnly = true)
    public List<WorkflowSession> listUserSessions(User owner) {
        return workflowSessionRepository.findByOwnerOrderByCreatedAtDesc(owner);
    }

    /** Lists active workflow sessions for a user. */
    @Transactional(readOnly = true)
    public List<WorkflowSession> listActiveSessions(User owner) {
        return workflowSessionRepository.findActiveSessionsByOwner(owner);
    }

    /**
     * Adds additional participants to an existing session. Each one whose request has {@code
     * sendNotification} set is emailed an invitation once the transaction commits.
     */
    @Transactional
    public void addParticipants(
            String sessionId, List<ParticipantRequest> participants, User owner) {
        WorkflowSession session = lockActiveSessionForOwner(sessionId, owner);

        if (!session.isActive()) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "Cannot add participants to inactive workflow");
        }
        requireNotAwaitingDevices(session);

        addParticipantsToSession(session, participants);
        log.info("Added {} participants to session {}", participants.size(), sessionId);
    }

    /** Removes a participant from a workflow session. */
    @Transactional
    public void removeParticipant(String sessionId, Long participantId, User owner) {
        WorkflowSession session = lockActiveSessionForOwner(sessionId, owner);
        requireNotAwaitingDevices(session);

        WorkflowParticipant participant =
                workflowParticipantRepository
                        .findById(participantId)
                        .orElseThrow(
                                () ->
                                        new ResponseStatusException(
                                                HttpStatus.NOT_FOUND,
                                                "Participant not found: " + participantId));

        if (!participant.getWorkflowSession().equals(session)) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "Participant not in this workflow session");
        }

        session.removeParticipant(participant);
        workflowParticipantRepository.delete(participant);
        log.info("Removed participant {} from session {}", participantId, sessionId);
    }

    /** Updates participant status (e.g., NOTIFIED, VIEWED, SIGNED). */
    public void updateParticipantStatus(Long participantId, ParticipantStatus newStatus) {
        WorkflowParticipant participant =
                workflowParticipantRepository
                        .findById(participantId)
                        .orElseThrow(
                                () ->
                                        new ResponseStatusException(
                                                HttpStatus.NOT_FOUND,
                                                "Participant not found: " + participantId));

        participant.setStatus(newStatus);
        workflowParticipantRepository.save(participant);
        log.debug("Updated participant {} status to {}", participantId, newStatus);
    }

    /** Adds a notification message to a participant's history. */
    public void addParticipantNotification(Long participantId, String message) {
        WorkflowParticipant participant =
                workflowParticipantRepository
                        .findById(participantId)
                        .orElseThrow(
                                () ->
                                        new ResponseStatusException(
                                                HttpStatus.NOT_FOUND,
                                                "Participant not found: " + participantId));

        String timestampedMessage = LocalDateTime.now().toString() + ": " + message;
        participant.addNotification(timestampedMessage);
        workflowParticipantRepository.save(participant);
    }

    /** Stores the processed/finalized file for a workflow session. */
    public void storeProcessedFile(WorkflowSession session, byte[] fileData, String filename)
            throws IOException {
        log.info("Storing processed file for session {}", session.getSessionId());

        // Create a temporary multipart file wrapper
        MultipartFile processedFile = new ByteArrayMultipartFile(fileData, filename);

        // Store using StorageProvider
        StoredFile storedFile =
                storeWorkflowFile(session.getOwner(), processedFile, FilePurpose.SIGNING_SIGNED);

        // Link to session
        storedFile.setWorkflowSession(session);
        session.setProcessedFile(storedFile);

        storedFileRepository.save(storedFile);
        workflowSessionRepository.save(session);
    }

    /**
     * Marks a workflow session as finalized. Participants are emailed that it is complete once the
     * transaction commits, so store the processed file first.
     */
    public void finalizeSession(String sessionId, User owner) {
        WorkflowSession session = lockActiveSessionForOwner(sessionId, owner);

        if (session.isFinalized()) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "Workflow session already finalized");
        }

        session.setFinalized(true);
        session.setStatus(WorkflowStatus.COMPLETED);
        workflowSessionRepository.save(session);
        eventPublisher.publishEvent(new SigningCompletionEvent(sessionId));

        log.info("Finalized workflow session {}", sessionId);
    }

    /** Retrieves the processed file data for a workflow session. */
    @Transactional
    public byte[] getProcessedFile(String sessionId, User owner) throws IOException {
        // A device signature replaces this file and deletes the old one; the lock keeps it
        // readable.
        WorkflowSession session = lockSession(sessionId);
        if (!session.getOwner().equals(owner)) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN, "Not authorized to access this workflow session");
        }
        return readProcessedFile(session);
    }

    /**
     * Reads a stored blob, translating a revoked encryption key into 403 the same way {@code
     * FileStorageService} does. Without this the callers' {@code IOException} handling would report
     * an administrator's deliberate revocation as a server error.
     */
    private byte[] readBlob(String storageKey) throws IOException {
        try {
            return storageProvider.load(storageKey).getContentAsByteArray();
        } catch (StorageKeyRevokedException e) {
            log.warn("Access to workflow blob {} denied: {}", storageKey, e.getMessage());
            throw StorageEncryptionErrors.revoked(e);
        }
    }

    /**
     * The document a share-token holder downloads: the signed PDF once the session is finalized, so
     * the link in the completion email delivers it, otherwise the original. Resolves the token in
     * its own transaction because the participant's session is lazy and open-in-view is off.
     */
    @Transactional(readOnly = true)
    public ParticipantDocument getParticipantDocument(String shareToken) throws IOException {
        WorkflowParticipant participant =
                workflowParticipantRepository
                        .findByShareToken(shareToken)
                        .orElseThrow(
                                () ->
                                        new ResponseStatusException(
                                                HttpStatus.FORBIDDEN,
                                                "Invalid or expired participant token"));
        if (participant.isExpired()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Participant access expired");
        }
        WorkflowSession session = participant.getWorkflowSession();
        boolean signed = session.isFinalized() && session.getProcessedFile() != null;
        StoredFile file = signed ? session.getProcessedFile() : session.getOriginalFile();
        if (file == null) {
            throw new ResponseStatusException(
                    HttpStatus.NOT_FOUND, "Document not available for this session");
        }
        return new ParticipantDocument(
                signed ? readBlob(file.getStorageKey()) : readOriginal(session),
                signed ? file.getOriginalFilename() : session.getDocumentName());
    }

    public record ParticipantDocument(byte[] content, String filename) {}

    /** Retrieves the original file data for a workflow session. */
    @Transactional(readOnly = true)
    public byte[] getOriginalFile(String sessionId) throws IOException {
        WorkflowSession session = getSession(sessionId);
        if (session.getOriginalFile() == null) {
            throw new ResponseStatusException(
                    HttpStatus.NOT_FOUND,
                    "Original file no longer available (session may be finalized)");
        }
        return readOriginal(session);
    }

    /**
     * Reads the session's original document, throwing 409 if it no longer matches the digest
     * recorded when the session was created. A session with no recorded digest predates digest
     * recording and is served unchecked; its document is covered by {@code
     * FileStorageService#replaceFile} refusing to replace signing documents.
     */
    private byte[] readOriginal(WorkflowSession session) throws IOException {
        byte[] content = readBlob(session.getOriginalFile().getStorageKey());
        Map<String, Object> metadata = session.getWorkflowMetadata();
        Object expected = metadata != null ? metadata.get(ORIGINAL_DIGEST_KEY) : null;
        if (expected != null && !expected.equals(sha256Hex(content))) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT, "The signing document does not match this session");
        }
        return content;
    }

    private static String sha256Hex(byte[] content) {
        return HexFormat.of().formatHex(sha256().digest(content));
    }

    private static String sha256Hex(InputStream content) throws IOException {
        MessageDigest digest = sha256();
        try (DigestInputStream in = new DigestInputStream(content, digest)) {
            in.transferTo(OutputStream.nullOutputStream());
        }
        return HexFormat.of().formatHex(digest.digest());
    }

    private static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Deletes a workflow session and associated files. */
    @Transactional
    public void deleteSession(String sessionId, User owner) {
        WorkflowSession session = lockSession(sessionId);
        if (!session.getOwner().equals(owner)) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN, "Not authorized to access this workflow session");
        }

        if (session.isFinalized()) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Cannot delete a finalized session. The signed PDF remains accessible from your session history.");
        }

        // Delete physical storage files (non-fatal; may already be absent)
        try {
            if (session.getOriginalFile() != null) {
                storageProvider.delete(session.getOriginalFile().getStorageKey());
            }
            if (session.getProcessedFile() != null) {
                storageProvider.delete(session.getProcessedFile().getStorageKey());
            }
        } catch (Exception e) {
            log.error("Error deleting files for session {}", sessionId, e);
        }

        // Clear only the StoredFile → WorkflowSession back-reference before deleting.
        //
        // We do NOT null session.originalFile here because that would emit an UPDATE with
        // original_file_id=NULL, violating the NOT NULL constraint.  There is no need to — a
        // DELETE statement removes the row entirely, so the NOT NULL constraint never triggers.
        //
        // We DO null StoredFile.workflowSession (workflow_session_id IS nullable) so that
        // Hibernate does not see a persistent StoredFile referencing a "removed" WorkflowSession
        // during flush, which would throw TransientPropertyValueException.
        StoredFile originalFile = session.getOriginalFile();
        StoredFile processedFile = session.getProcessedFile();
        if (originalFile != null) {
            originalFile.setWorkflowSession(null);
            storedFileRepository.save(originalFile);
        }
        if (processedFile != null) {
            processedFile.setWorkflowSession(null);
            storedFileRepository.save(processedFile);
        }

        // Delete the session row. Cascades to WorkflowParticipant via orphanRemoval=true.
        workflowSessionRepository.delete(session);

        // StoredFile rows can now be deleted — the workflow_sessions FK is gone.
        if (originalFile != null) storedFileRepository.delete(originalFile);
        if (processedFile != null) storedFileRepository.delete(processedFile);
        log.info("Deleted workflow session {}", sessionId);
    }

    // ===== SIGN REQUEST METHODS (Participant View) =====

    /**
     * List all sign requests where the user is a participant.
     *
     * @param user The participant user
     * @return List of sign request summaries
     */
    @Transactional(readOnly = true)
    public List<stirling.software.proprietary.workflow.dto.SignRequestSummaryDTO> listSignRequests(
            User user) {
        List<WorkflowParticipant> participations =
                workflowParticipantRepository.findByUserOrderByLastUpdatedDesc(user);

        return participations.stream()
                .map(
                        p -> {
                            WorkflowSession session = p.getWorkflowSession();
                            stirling.software.proprietary.workflow.dto.SignRequestSummaryDTO dto =
                                    new stirling.software.proprietary.workflow.dto
                                            .SignRequestSummaryDTO();
                            dto.setSessionId(session.getSessionId());
                            dto.setDocumentName(session.getDocumentName());
                            dto.setOwnerUsername(session.getOwner().getUsername());
                            dto.setCreatedAt(session.getCreatedAt().toString());
                            dto.setDueDate(
                                    session.getDueDate() != null
                                            ? session.getDueDate().toString()
                                            : null);
                            dto.setMyStatus(p.getStatus());
                            dto.setFinalized(session.isFinalized());
                            dto.setAccessExpired(p.isExpired());
                            dto.setClosed(
                                    !session.isActive()
                                            || dto.isAccessExpired()
                                            || p.getStatus() == ParticipantStatus.DECLINED
                                            || p.getAccessRole() != ShareAccessRole.EDITOR);
                            return dto;
                        })
                .toList();
    }

    /**
     * Get detailed information about a sign request.
     *
     * @param sessionId The session ID
     * @param user The participant user
     * @return Sign request detail
     */
    @Transactional
    public stirling.software.proprietary.workflow.dto.SignRequestDetailDTO getSignRequestDetail(
            String sessionId, User user) {
        WorkflowSession session = lockSession(sessionId);
        WorkflowParticipant participant = getParticipantForUser(session, user);
        requireUnexpiredAccess(participant);
        if (session.isActive()
                && (participant.getStatus() == ParticipantStatus.PENDING
                        || participant.getStatus() == ParticipantStatus.NOTIFIED)) {
            participant.setStatus(ParticipantStatus.VIEWED);
            workflowParticipantRepository.save(participant);
        }

        stirling.software.proprietary.workflow.dto.SignRequestDetailDTO dto =
                new stirling.software.proprietary.workflow.dto.SignRequestDetailDTO();
        dto.setSessionId(session.getSessionId());
        dto.setDocumentName(session.getDocumentName());
        dto.setOwnerUsername(session.getOwner().getUsername());
        dto.setMessage(session.getMessage());
        dto.setDueDate(session.getDueDate());
        dto.setCreatedAt(session.getCreatedAt().toString());
        dto.setMyStatus(participant.getStatus());
        dto.setFinalized(session.isFinalized());
        dto.setParticipants(
                stirling.software.proprietary.workflow.util.WorkflowMapper
                        .toSigningParticipantPreviews(session, objectMapper));
        dto.setCanSign(
                session.isActive()
                        && !DeviceSigningService.awaiting(session)
                        && !participant.hasCompleted()
                        && participant.getAccessRole() == ShareAccessRole.EDITOR);

        // Load signature appearance settings from workflow metadata
        Map<String, Object> metadata = session.getWorkflowMetadata();
        if (metadata != null && !metadata.isEmpty()) {
            dto.setShowSignature(
                    metadata.containsKey("showSignature")
                            ? (Boolean) metadata.get("showSignature")
                            : false);
            dto.setPageNumber(
                    metadata.containsKey("pageNumber")
                            ? ((Number) metadata.get("pageNumber")).intValue()
                            : null);
            dto.setReason(metadata.containsKey("reason") ? (String) metadata.get("reason") : null);
            dto.setLocation(
                    metadata.containsKey("location") ? (String) metadata.get("location") : null);
            dto.setShowLogo(
                    metadata.containsKey("showLogo") ? (Boolean) metadata.get("showLogo") : false);
        } else {
            // Default values if no metadata
            dto.setShowSignature(false);
            dto.setPageNumber(null);
            dto.setReason(null);
            dto.setLocation(null);
            dto.setShowLogo(false);
        }
        SigningAppearanceService.SessionStamp stamp =
                SigningAppearanceService.SessionStamp.of(session);
        dto.setShowCertificateDetails(stamp.showCertificateDetails());
        dto.setIncludeSummaryPage(stamp.includeSummaryPage());
        dto.setClaimedFields(SigningAppearanceService.claimedFields(session, participant));
        dto.setDeviceSigning(DeviceSigningService.deviceKeyFor(session, participant));
        dto.setAwaitingDevices(DeviceSigningService.awaiting(session));
        dto.setSignsOnDevice(DeviceSigningService.declaresDevice(participant));

        return dto;
    }

    /**
     * Get the document for a sign request.
     *
     * <p>After finalization, returns the signed document. Before finalization, returns the
     * original.
     *
     * @param sessionId The session ID
     * @param user The participant user
     * @return PDF document bytes
     */
    @Transactional
    public byte[] getSignRequestDocument(String sessionId, User user) {
        // As in getProcessedFile: a device signature may be replacing the file being read.
        WorkflowSession session = lockSession(sessionId);
        requireUnexpiredAccess(getParticipantForUser(session, user));

        // After finalization, serve the signed document instead of the original
        boolean signed =
                (session.isFinalized() || DeviceSigningService.awaiting(session))
                        && session.getProcessedFile() != null;
        StoredFile fileToServe = signed ? session.getProcessedFile() : session.getOriginalFile();

        if (fileToServe == null) {
            throw new ResponseStatusException(
                    HttpStatus.NOT_FOUND, "Document not available for this session");
        }

        try {
            return signed ? readBlob(fileToServe.getStorageKey()) : readOriginal(session);
        } catch (IOException e) {
            log.error("Failed to retrieve document for session {}", sessionId, e);
            throw new ResponseStatusException(
                    HttpStatus.INTERNAL_SERVER_ERROR, "Failed to retrieve document");
        }
    }

    /**
     * Sign a document in a workflow session. The owner is emailed the session's progress once the
     * transaction commits.
     *
     * @param sessionId The session ID
     * @param user The participant user
     * @param request Sign document request with certificate and optional wet signature
     */
    public void signDocument(
            String sessionId,
            User user,
            stirling.software.proprietary.workflow.dto.SignDocumentRequest request) {
        WorkflowSession session = lockSession(sessionId);
        WorkflowParticipant participant = getParticipantForUser(session, user);
        ensureParticipantCanRespond(participant);

        // Build metadata JSON containing certificate submission and wet signature data
        // Merge with existing metadata if present (preserves owner-configured appearance
        // settings); signer-only keys come from this submission alone.
        Map<String, Object> metadata = new HashMap<>();

        // Get existing metadata if present
        Map<String, Object> existingMetadata = participant.getParticipantMetadata();
        if (existingMetadata != null && !existingMetadata.isEmpty()) {
            metadata = new HashMap<>(existingMetadata);
            metadata.keySet().removeAll(SIGNER_ONLY_METADATA_KEYS);
        }

        Map<String, Object> certSubmission;
        if (DeviceSigningService.CERT_TYPE.equals(request.getCertType())) {
            certSubmission = DeviceSigningService.submission(request);
        } else {
            ensureCertificateTypeAllowed(request.getCertType());
            ensureCertificateFilesPresent(
                    request.getCertType(),
                    request.getP12File(),
                    request.getJksFile(),
                    request.getPrivateKeyFile(),
                    request.getCertFile());
            certSubmission = keystoreSubmission(request);
        }
        metadata.put("certificateSubmission", certSubmission);
        captureStampAppearance(session, participant, request, metadata);

        // 2. Parse wet signatures from JSON string if provided
        if (request.getWetSignaturesData() != null && !request.getWetSignaturesData().isBlank()) {
            if (request.getWetSignaturesData().length() > 5 * 1024 * 1024) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST, "Wet signatures data exceeds maximum allowed size");
            }
            try {
                List<WetSignatureMetadata> wetSigs =
                        objectMapper.readValue(
                                request.getWetSignaturesData(),
                                new TypeReference<List<WetSignatureMetadata>>() {});
                validateWetSignatures(session, wetSigs);
                request.setWetSignatures(wetSigs);
                log.info("Parsed {} wet signatures from wetSignaturesData", wetSigs.size());
            } catch (JacksonException e) {
                log.error("Failed to parse wetSignaturesData: {}", e.getMessage());
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST, "Invalid wet signatures data");
            }
        }

        // 3. Store wet signatures metadata if provided (supports multiple signatures)
        if (request.hasWetSignatures()) {
            List<WetSignatureMetadata> wetSigs = request.extractWetSignatureMetadata();
            List<Map<String, Object>> wetSignatures = new ArrayList<>();

            for (WetSignatureMetadata wetSig : wetSigs) {
                Map<String, Object> wetSignature = new HashMap<>();
                wetSignature.put("type", wetSig.getType());
                wetSignature.put("data", wetSig.getData());
                wetSignature.put("page", wetSig.getPage());
                wetSignature.put("x", wetSig.getX());
                wetSignature.put("y", wetSig.getY());
                wetSignature.put("width", wetSig.getWidth());
                wetSignature.put("height", wetSig.getHeight());
                wetSignatures.add(wetSignature);
            }

            // Always store as array
            metadata.put("wetSignatures", wetSignatures);

            log.info(
                    "Stored {} wet signature(s) metadata for participant {}",
                    wetSignatures.size(),
                    user.getUsername());
        }

        // 4. Store metadata in participant (JPA converter handles JSON serialization)
        participant.setParticipantMetadata(metadata);
        log.info(
                "Stored signature metadata for participant ID {}, email {}: {} wet signatures, cert type: {}",
                participant.getId(),
                user.getUsername(),
                metadata.containsKey("wetSignatures")
                        ? ((List<?>) metadata.get("wetSignatures")).size()
                        : 0,
                ((Map<?, ?>) metadata.get("certificateSubmission")).get("certType"));

        // 5. Update participant status
        participant.setStatus(ParticipantStatus.SIGNED);
        workflowParticipantRepository.save(participant);
        eventPublisher.publishEvent(new SigningResponseEvent(participant.getId(), null));

        log.info(
                "User {} signed document in session {} - certificate and signature data stored",
                user.getUsername(),
                sessionId);
    }

    /** Checks an uploaded or server-held certificate and returns what to store for it. */
    private Map<String, Object> keystoreSubmission(SignDocumentRequest request) {
        // 1. Validate certificate before storing — throws 400 if invalid, expired, or wrong
        // password
        if (request.getCertType() != null
                && !"SERVER".equalsIgnoreCase(request.getCertType())
                && request.getP12File() != null
                && !request.getP12File().isEmpty()) {
            try {
                certificateSubmissionValidator.validateAndExtractInfo(
                        request.getP12File().getBytes(),
                        request.getCertType(),
                        request.getPassword());
            } catch (ResponseStatusException e) {
                throw e;
            } catch (IOException e) {
                log.error("Failed to read P12 keystore file for validation", e);
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST, "Failed to process certificate file");
            }
        }

        // Validate an uploaded JKS keystore too (same early rejection as P12/PFX).
        if ("JKS".equalsIgnoreCase(request.getCertType())
                && request.getJksFile() != null
                && !request.getJksFile().isEmpty()) {
            try {
                certificateSubmissionValidator.validateAndExtractInfo(
                        request.getJksFile().getBytes(), "JKS", request.getPassword());
            } catch (ResponseStatusException e) {
                throw e;
            } catch (IOException e) {
                log.error("Failed to read JKS keystore file for validation", e);
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST, "Failed to process certificate file");
            }
        }

        Map<String, Object> certSubmission = new HashMap<>();
        certSubmission.put("password", metadataEncryptionService.encrypt(request.getPassword()));

        if ("PEM".equalsIgnoreCase(request.getCertType())) {
            // PEM uploads are a separate private key + certificate, not a keystore. Convert them to
            // a PKCS12 keystore here so finalization signs via the standard PKCS12 path.
            byte[] p12 =
                    buildPkcs12FromPem(
                            request.getPrivateKeyFile(),
                            request.getCertFile(),
                            request.getPassword());
            // Give PEM the same early validation (expiry, key recovery, test-sign) as uploaded
            // PKCS12/JKS keystores, so an expired or unusable cert is rejected now rather than at
            // finalization.
            certificateSubmissionValidator.validateAndExtractInfo(
                    p12, "PKCS12", request.getPassword());
            certSubmission.put("certType", "PKCS12");
            // Store the keystore encrypted at rest.
            certSubmission.put("p12Keystore", metadataEncryptionService.encryptBytes(p12));
        } else {
            certSubmission.put("certType", request.getCertType());
            // Encrypt the uploaded keystore at rest: PKCS12/PFX → p12Keystore, JKS → jksKeystore.
            if (request.getP12File() != null && !request.getP12File().isEmpty()) {
                try {
                    certSubmission.put(
                            "p12Keystore",
                            metadataEncryptionService.encryptBytes(
                                    request.getP12File().getBytes()));
                } catch (IOException e) {
                    log.error("Failed to read P12 keystore file", e);
                    throw new ResponseStatusException(
                            HttpStatus.BAD_REQUEST, "Failed to process certificate file");
                }
            } else if (request.getJksFile() != null && !request.getJksFile().isEmpty()) {
                try {
                    certSubmission.put(
                            "jksKeystore",
                            metadataEncryptionService.encryptBytes(
                                    request.getJksFile().getBytes()));
                } catch (IOException e) {
                    log.error("Failed to read JKS keystore file", e);
                    throw new ResponseStatusException(
                            HttpStatus.BAD_REQUEST, "Failed to process certificate file");
                }
            }
        }

        certSubmission.put("reason", request.getReason());
        certSubmission.put("location", request.getLocation());
        return certSubmission;
    }

    /** The current signed document, before or after its device signatures. */
    public byte[] readProcessedFile(WorkflowSession session) throws IOException {
        if (session.getProcessedFile() == null) {
            throw new ResponseStatusException(
                    HttpStatus.NOT_FOUND, "No processed file available for this session");
        }
        return readBlob(session.getProcessedFile().getStorageKey());
    }

    /** Swaps the processed file for {@code fileData}, deleting the one it replaces. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void replaceProcessedFile(WorkflowSession session, byte[] fileData) throws IOException {
        StoredFile previous = session.getProcessedFile();
        String filename =
                previous != null
                        ? previous.getOriginalFilename()
                        : session.getDocumentName().replaceFirst("(?i)\\.pdf$", "") + ".pdf";
        storeProcessedFile(session, fileData, filename);
        if (previous != null) {
            previous.setWorkflowSession(null);
            storedFileRepository.delete(previous);
            // A rollback keeps pointing at the previous file, so its blob goes only after commit.
            deleteBlobAfterCommit(previous.getStorageKey());
        }
    }

    private void deleteBlobAfterCommit(String storageKey) {
        // REQUIRES_NEW: the committed transaction is still bound to the thread, and the database
        // provider's delete would join it and never be flushed.
        TransactionTemplate separate = new TransactionTemplate(transactionManager);
        separate.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        TransactionSynchronizationManager.registerSynchronization(
                new TransactionSynchronization() {
                    @Override
                    public void afterCommit() {
                        try {
                            separate.executeWithoutResult(status -> deleteBlob(storageKey));
                        } catch (Exception e) {
                            log.warn("Could not delete replaced signing file {}", storageKey, e);
                        }
                    }
                });
    }

    private void deleteBlob(String storageKey) {
        try {
            storageProvider.delete(storageKey);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** Stores the participant's checked stamp, or drops it when the session draws none. */
    public void captureStampAppearance(
            WorkflowSession session,
            WorkflowParticipant participant,
            StampAppearanceRequest request,
            Map<String, Object> metadata) {
        if (!SigningAppearanceService.SessionStamp.of(session).stampsShown()) {
            metadata.remove(SigningAppearanceService.METADATA_KEY);
            return;
        }
        try {
            Map<String, Object> stamp =
                    signingAppearanceService.capture(
                            session, participant, request, getOriginalFile(session.getSessionId()));
            if (stamp == null) {
                metadata.remove(SigningAppearanceService.METADATA_KEY);
            } else {
                metadata.put(SigningAppearanceService.METADATA_KEY, stamp);
            }
        } catch (IOException e) {
            log.error("Could not check the stamp for session {}", session.getSessionId(), e);
            throw new ResponseStatusException(
                    HttpStatus.INTERNAL_SERVER_ERROR, "Could not check the signature placement");
        }
    }

    /**
     * Decline a sign request. The owner is emailed the session's progress once the transaction
     * commits.
     *
     * @param sessionId The session ID
     * @param user The participant user
     */
    public void declineSignRequest(String sessionId, User user) {
        WorkflowSession session = lockSession(sessionId);
        WorkflowParticipant participant = getParticipantForUser(session, user);
        ensureParticipantCanRespond(participant);

        participant.setStatus(ParticipantStatus.DECLINED);
        workflowParticipantRepository.save(participant); // updatedAt is auto-updated
        eventPublisher.publishEvent(new SigningResponseEvent(participant.getId(), null));

        log.info("User {} declined sign request for session {}", user.getUsername(), sessionId);
    }

    /**
     * Get participant record for a user in a session.
     *
     * @param session The workflow session
     * @param user The user
     * @return Participant record
     * @throws ResponseStatusException if user is not a participant
     */
    private WorkflowParticipant getParticipantForUser(WorkflowSession session, User user) {
        return session.getParticipants().stream()
                .filter(p -> p.getUser() != null && p.getUser().equals(user))
                .findFirst()
                .orElseThrow(
                        () ->
                                new ResponseStatusException(
                                        HttpStatus.FORBIDDEN,
                                        "User is not a participant in this session"));
    }

    /**
     * Converts an uploaded PEM private key + certificate into a PKCS12 keystore (protected with the
     * supplied password) so finalization can sign via the standard PKCS12 path.
     */
    public byte[] buildPkcs12FromPem(
            MultipartFile privateKeyFile, MultipartFile certFile, String password) {
        if (privateKeyFile == null
                || privateKeyFile.isEmpty()
                || certFile == null
                || certFile.isEmpty()) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "PEM signing requires both a private key file and a certificate file");
        }
        char[] pw = password != null ? password.toCharArray() : new char[0];
        try {
            PrivateKey privateKey = readPemPrivateKey(privateKeyFile.getBytes(), pw);
            Certificate cert =
                    CertificateFactory.getInstance("X.509")
                            .generateCertificate(new ByteArrayInputStream(certFile.getBytes()));
            KeyStore keyStore = KeyStore.getInstance("PKCS12");
            keyStore.load(null, null);
            keyStore.setKeyEntry("alias", privateKey, pw, new Certificate[] {cert});
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            keyStore.store(out, pw);
            return out.toByteArray();
        } catch (ResponseStatusException e) {
            throw e;
        } catch (Exception e) {
            log.error("Failed to build keystore from PEM certificate", e);
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Failed to read PEM certificate — check the key/certificate files and password");
        }
    }

    /** Reads a PEM private key (PKCS8/PKCS1, optionally password-encrypted). */
    private PrivateKey readPemPrivateKey(byte[] pemBytes, char[] password) throws Exception {
        try (PEMParser pemParser =
                new PEMParser(new InputStreamReader(new ByteArrayInputStream(pemBytes)))) {
            Object pemObject = pemParser.readObject();
            JcaPEMKeyConverter converter = new JcaPEMKeyConverter().setProvider("BC");
            PrivateKeyInfo keyInfo;
            switch (pemObject) {
                case PKCS8EncryptedPrivateKeyInfo encrypted -> {
                    if (!hasSupportedEncryptionParameters(encrypted.getEncryptionAlgorithm())) {
                        throw new ResponseStatusException(
                                HttpStatus.BAD_REQUEST,
                                "Unsupported PEM private key encryption parameters");
                    }
                    InputDecryptorProvider decryptor =
                            new JceOpenSSLPKCS8DecryptorProviderBuilder().build(password);
                    keyInfo = encrypted.decryptPrivateKeyInfo(decryptor);
                }
                case PEMEncryptedKeyPair encryptedKeyPair -> {
                    PEMDecryptorProvider decryptor =
                            new JcePEMDecryptorProviderBuilder().build(password);
                    keyInfo = encryptedKeyPair.decryptKeyPair(decryptor).getPrivateKeyInfo();
                }
                case PEMKeyPair keyPair -> keyInfo = keyPair.getPrivateKeyInfo();
                case PrivateKeyInfo info -> keyInfo = info;
                case null, default ->
                        throw new ResponseStatusException(
                                HttpStatus.BAD_REQUEST, "Unsupported PEM private key format");
            }
            return converter.getPrivateKey(keyInfo);
        }
    }

    private static boolean hasSupportedEncryptionParameters(AlgorithmIdentifier encryption) {
        ASN1Encodable parameters = encryption.getParameters();
        if (parameters == null) {
            return false;
        }
        try {
            if (PKCSObjectIdentifiers.id_PBES2.equals(encryption.getAlgorithm())) {
                return hasSupportedKeyDerivation(
                        PBES2Parameters.getInstance(parameters).getKeyDerivationFunc());
            }
            ASN1Sequence pbeParameters = ASN1Sequence.getInstance(parameters);
            return pbeParameters.size() == 2
                    && KeyDerivationLimits.allowsIterations(
                            ASN1Integer.getInstance(pbeParameters.getObjectAt(1)).getValue());
        } catch (RuntimeException e) {
            // BouncyCastle's ASN.1 parsers report malformed input with several unchecked types,
            // not only IllegalArgumentException.
            return false;
        }
    }

    private static boolean hasSupportedKeyDerivation(KeyDerivationFunc kdf) {
        ASN1Encodable parameters = kdf.getParameters();
        if (parameters == null) {
            return false;
        }
        if (PKCSObjectIdentifiers.id_PBKDF2.equals(kdf.getAlgorithm())) {
            PBKDF2Params pbkdf2 = PBKDF2Params.getInstance(parameters);
            return ALLOWED_PBKDF2_PRFS.contains(pbkdf2.getPrf().getAlgorithm())
                    && KeyDerivationLimits.allowsIterations(pbkdf2.getIterationCount());
        }
        if (MiscObjectIdentifiers.id_scrypt.equals(kdf.getAlgorithm())) {
            ScryptParams scrypt = ScryptParams.getInstance(parameters);
            return KeyDerivationLimits.allowsScrypt(
                    scrypt.getCostParameter(),
                    scrypt.getBlockSize(),
                    scrypt.getParallelizationParameter());
        }
        return false;
    }

    /** Helper class to wrap byte array as MultipartFile. */
    private static class ByteArrayMultipartFile implements MultipartFile {
        private final byte[] content;
        private final String filename;

        public ByteArrayMultipartFile(byte[] content, String filename) {
            this.content = content;
            this.filename = filename;
        }

        @Override
        public String getName() {
            return "file";
        }

        @Override
        public String getOriginalFilename() {
            return filename;
        }

        @Override
        public String getContentType() {
            return "application/pdf";
        }

        @Override
        public boolean isEmpty() {
            return content == null || content.length == 0;
        }

        @Override
        public long getSize() {
            return content.length;
        }

        @Override
        public byte[] getBytes() {
            return content;
        }

        @Override
        public java.io.InputStream getInputStream() {
            return new java.io.ByteArrayInputStream(content);
        }

        @Override
        public void transferTo(java.io.File dest) throws IOException {
            java.nio.file.Files.write(dest.toPath(), content);
        }
    }
}
