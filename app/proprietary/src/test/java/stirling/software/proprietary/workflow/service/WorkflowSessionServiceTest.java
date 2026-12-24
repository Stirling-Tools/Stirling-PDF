package stirling.software.proprietary.workflow.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

import java.io.IOException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicLong;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.server.ResponseStatusException;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.ApplicationProperties.Storage;
import stirling.software.common.model.ApplicationProperties.Storage.Signing;
import stirling.software.common.service.LicenseServiceInterface;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.storage.crypto.StorageKeyRevokedException;
import stirling.software.proprietary.storage.model.ShareAccessRole;
import stirling.software.proprietary.storage.model.StoredFile;
import stirling.software.proprietary.storage.provider.StorageProvider;
import stirling.software.proprietary.storage.provider.StoredObject;
import stirling.software.proprietary.storage.repository.StoredFileRepository;
import stirling.software.proprietary.workflow.dto.SignDocumentRequest;
import stirling.software.proprietary.workflow.dto.WorkflowCreationRequest;
import stirling.software.proprietary.workflow.model.ParticipantStatus;
import stirling.software.proprietary.workflow.model.WorkflowParticipant;
import stirling.software.proprietary.workflow.model.WorkflowSession;
import stirling.software.proprietary.workflow.model.WorkflowStatus;
import stirling.software.proprietary.workflow.model.WorkflowType;
import stirling.software.proprietary.workflow.notification.SigningInvitationEvent;
import stirling.software.proprietary.workflow.notification.SigningResponseEvent;
import stirling.software.proprietary.workflow.repository.WorkflowParticipantRepository;
import stirling.software.proprietary.workflow.repository.WorkflowSessionRepository;

import tools.jackson.databind.ObjectMapper;

@ExtendWith(MockitoExtension.class)
class WorkflowSessionServiceTest {

    @Mock private WorkflowSessionRepository workflowSessionRepository;
    @Mock private WorkflowParticipantRepository workflowParticipantRepository;
    @Mock private StoredFileRepository storedFileRepository;
    @Mock private UserRepository userRepository;
    @Mock private StorageProvider storageProvider;
    @Mock private ObjectMapper objectMapper;
    @Mock private ApplicationProperties applicationProperties;
    @Mock private MetadataEncryptionService metadataEncryptionService;
    @Mock private ApplicationEventPublisher eventPublisher;

    @Mock private LicenseServiceInterface licenseService;
    @Mock private stirling.software.common.service.CustomPDFDocumentFactory pdfDocumentFactory;
    @InjectMocks private WorkflowSessionService service;

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.EnumSource(
            value = ShareAccessRole.class,
            names = {"VIEWER", "COMMENTER"})
    void readOnlyParticipantsCannotSignOrDecline(ShareAccessRole role) {
        User user = user("reader");
        WorkflowParticipant participant = pendingParticipant(user);
        participant.setAccessRole(role);
        sessionWithParticipant("restricted", participant);
        assertThatThrownBy(
                        () -> service.signDocument("restricted", user, new SignDocumentRequest()))
                .isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("signing permission");
        assertThatThrownBy(() -> service.declineSignRequest("restricted", user))
                .isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("signing permission");
        verify(workflowParticipantRepository, never()).save(any());
    }

    @Test
    void expiredAccessRejectsSigningDecliningAndDocumentAccess() {
        User user = user("expired");
        WorkflowParticipant participant = pendingParticipant(user);
        participant.setExpiresAt(java.time.LocalDateTime.now().minusSeconds(1));
        sessionWithParticipant("expired", participant);
        assertThatThrownBy(() -> service.getSignRequestDetail("expired", user))
                .isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("access expired");
        assertThatThrownBy(() -> service.signDocument("expired", user, new SignDocumentRequest()))
                .isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("access expired");
        assertThatThrownBy(() -> service.declineSignRequest("expired", user))
                .isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("access expired");
        assertThatThrownBy(() -> service.getSignRequestDocument("expired", user))
                .isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("access expired");
        verify(workflowParticipantRepository, never()).save(any());
    }

    @Test
    void unlicensedPersonalSubmissionIsRejectedBeforeStoringSecrets() {
        when(licenseService.isRunningProOrHigher()).thenReturn(false);
        User user = user("unlicensed");
        sessionWithParticipant("unlicensed", pendingParticipant(user));
        SignDocumentRequest request = new SignDocumentRequest();
        request.setCertType("USER_CERT");
        assertThatThrownBy(() -> service.signDocument("unlicensed", user, request))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
        verifyNoInteractions(metadataEncryptionService);
        verify(workflowParticipantRepository, never()).save(any());
    }

    @Test
    void serverCertificateSubmissionDoesNotRequireALicense() {
        lenient().when(licenseService.isRunningProOrHigher()).thenReturn(false);
        User user = user("free-server");
        WorkflowParticipant participant = pendingParticipant(user);
        sessionWithParticipant("free-server", participant);
        SignDocumentRequest request = new SignDocumentRequest();
        request.setCertType("SERVER");

        service.signDocument("free-server", user, request);

        assertThat(participant.getStatus()).isEqualTo(ParticipantStatus.SIGNED);
        verifyNoInteractions(licenseService);
        verify(workflowParticipantRepository).save(participant);
    }

    @Test
    void advisoryDueDateDoesNotPreventSigning() {
        User user = user("late");
        WorkflowParticipant participant = pendingParticipant(user);
        WorkflowSession session = sessionWithParticipant("late", participant);
        session.setDueDate("2000-01-01");
        SignDocumentRequest request = new SignDocumentRequest();
        request.setCertType("SERVER");
        service.signDocument("late", user, request);
        assertThat(participant.getStatus()).isEqualTo(ParticipantStatus.SIGNED);
    }

    @BeforeEach
    void licensedInstallation() {
        lenient().when(licenseService.isRunningProOrHigher()).thenReturn(true);
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    @Test
    void noOneCanSignOrDeclineWhileFinalizationWaitsForADevice() {
        User user = user("erin");
        WorkflowSession session = sessionWithParticipant("waiting", pendingParticipant(user));
        session.setWorkflowMetadata(new java.util.HashMap<>());
        DeviceSigningService.awaitDevice(session, 99L, 0);

        assertThatThrownBy(() -> service.declineSignRequest("waiting", user))
                .isInstanceOfSatisfying(
                        ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
    }

    private WorkflowSession sessionWithParticipant(
            String sessionId, WorkflowParticipant participant) {
        WorkflowSession session = new WorkflowSession();
        session.setSessionId(sessionId);
        List<WorkflowParticipant> participants = new ArrayList<>();
        participants.add(participant);
        session.setParticipants(participants);
        participant.setWorkflowSession(session);
        lenient()
                .when(workflowSessionRepository.findBySessionIdForUpdate(sessionId))
                .thenReturn(Optional.of(session));
        lenient()
                .when(workflowSessionRepository.findBySessionId(sessionId))
                .thenReturn(Optional.of(session));
        return session;
    }

    private WorkflowParticipant pendingParticipant(User user) {
        WorkflowParticipant p = new WorkflowParticipant();
        p.setUser(user);
        p.setAccessRole(ShareAccessRole.EDITOR);
        p.setStatus(ParticipantStatus.PENDING);
        return p;
    }

    private User user(String username) {
        User u = new User();
        u.setUsername(username);
        return u;
    }

    // -------------------------------------------------------------------------
    // signDocument — status transition
    // -------------------------------------------------------------------------

    @Test
    void signDocument_transitionsParticipantToSigned() {
        User user = user("alice");
        WorkflowParticipant participant = pendingParticipant(user);
        participant.setId(5L);
        sessionWithParticipant("s1", participant);

        when(metadataEncryptionService.encrypt(any())).thenReturn("enc:pw");
        when(workflowParticipantRepository.save(any())).thenAnswer(i -> i.getArgument(0));

        SignDocumentRequest req = new SignDocumentRequest();
        req.setCertType("SERVER");

        service.signDocument("s1", user, req);

        ArgumentCaptor<WorkflowParticipant> captor =
                ArgumentCaptor.forClass(WorkflowParticipant.class);
        verify(workflowParticipantRepository).save(captor.capture());
        assertThat(captor.getValue().getStatus()).isEqualTo(ParticipantStatus.SIGNED);
        verify(eventPublisher).publishEvent(new SigningResponseEvent(5L, null));
    }

    // -------------------------------------------------------------------------
    // signDocument — certificate metadata
    // -------------------------------------------------------------------------

    @Test
    void signDocument_storesCertTypeAndEncryptedPasswordInMetadata() {
        User user = user("bob");
        WorkflowParticipant participant = pendingParticipant(user);
        sessionWithParticipant("s2", participant);

        when(metadataEncryptionService.encrypt("secret")).thenReturn("enc:secret");
        when(workflowParticipantRepository.save(any())).thenAnswer(i -> i.getArgument(0));

        SignDocumentRequest req = new SignDocumentRequest();
        req.setCertType("USER_CERT");
        req.setPassword("secret");

        service.signDocument("s2", user, req);

        ArgumentCaptor<WorkflowParticipant> captor =
                ArgumentCaptor.forClass(WorkflowParticipant.class);
        verify(workflowParticipantRepository).save(captor.capture());

        Map<String, Object> meta = captor.getValue().getParticipantMetadata();
        assertThat(meta).containsKey("certificateSubmission");

        @SuppressWarnings("unchecked")
        Map<String, Object> cert = (Map<String, Object>) meta.get("certificateSubmission");
        assertThat(cert.get("certType")).isEqualTo("USER_CERT");
        // Raw password must not be stored — only the encrypted form
        assertThat(cert.get("password")).isEqualTo("enc:secret");
        assertThat(cert.get("password")).isNotEqualTo("secret");
    }

    @Test
    void licensedPersonalSubmissionStoresStampReasonAndLocation() throws Exception {
        SigningAppearanceService appearances = mock(SigningAppearanceService.class);
        WorkflowSessionService svc =
                new WorkflowSessionService(
                        workflowSessionRepository,
                        workflowParticipantRepository,
                        storedFileRepository,
                        userRepository,
                        storageProvider,
                        objectMapper,
                        applicationProperties,
                        metadataEncryptionService,
                        mock(CertificateSubmissionValidator.class),
                        licenseService,
                        pdfDocumentFactory,
                        eventPublisher,
                        appearances,
                        mock(org.springframework.transaction.PlatformTransactionManager.class));
        User user = user("erin");
        WorkflowParticipant participant = pendingParticipant(user);
        WorkflowSession session = sessionWithParticipant("s9", participant);
        session.setWorkflowMetadata(new HashMap<>(Map.of("showSignature", true)));
        StoredFile original = new StoredFile();
        original.setStorageKey("1/stamp-me");
        session.setOriginalFile(original);
        byte[] pdf = "%PDF-1.7".getBytes();
        when(storageProvider.load("1/stamp-me"))
                .thenReturn(new org.springframework.core.io.ByteArrayResource(pdf));
        SignDocumentRequest req = new SignDocumentRequest();
        req.setCertType("USER_CERT");
        req.setFieldName("Signature1");
        req.setReason("Approved");
        req.setLocation("Leeds");
        when(appearances.capture(session, participant, req, pdf))
                .thenReturn(Map.of("fieldName", "Signature1"));

        svc.signDocument("s9", user, req);

        Map<String, Object> meta = participant.getParticipantMetadata();
        assertThat(meta).containsEntry("stampAppearance", Map.of("fieldName", "Signature1"));
        @SuppressWarnings("unchecked")
        Map<String, Object> cert = (Map<String, Object>) meta.get("certificateSubmission");
        assertThat(cert)
                .containsEntry("certType", "USER_CERT")
                .containsEntry("reason", "Approved")
                .containsEntry("location", "Leeds");
        assertThat(participant.getStatus()).isEqualTo(ParticipantStatus.SIGNED);
    }

    @Test
    void signDocument_certificateOnly_keepsOwnerSettingsAndDropsEarlierSignerKeys() {
        User user = user("dana");
        WorkflowParticipant participant = pendingParticipant(user);
        Map<String, Object> existing = new HashMap<>();
        existing.put("showSignature", true);
        existing.put("wetSignatures", List.of(Map.of("page", 0)));
        participant.setParticipantMetadata(existing);
        sessionWithParticipant("s8", participant);

        when(metadataEncryptionService.encrypt(any())).thenReturn("enc:pw");
        when(workflowParticipantRepository.save(any())).thenAnswer(i -> i.getArgument(0));

        SignDocumentRequest req = new SignDocumentRequest();
        req.setCertType("SERVER");

        service.signDocument("s8", user, req);

        assertThat(participant.getParticipantMetadata())
                .containsEntry("showSignature", true)
                .containsKey("certificateSubmission")
                .doesNotContainKey("wetSignatures");
    }

    @Test
    void signDocument_encryptsUploadedKeystoreBytesAtRest() throws Exception {
        // Use a REAL encryption service (not a mock) so we verify the persisted keystore is
        // genuinely AES-256-GCM encrypted, not merely base64-encoded.
        ApplicationProperties.AutomaticallyGenerated generated =
                new ApplicationProperties.AutomaticallyGenerated();
        generated.setKey("test-encryption-key-for-unit-tests-only");
        ApplicationProperties realProps = new ApplicationProperties();
        realProps.setAutomaticallyGenerated(generated);
        MetadataEncryptionService realEncryption = new MetadataEncryptionService(realProps);

        // Validator is exercised by the real flow but its result is irrelevant here, so stub it.
        CertificateSubmissionValidator validator = mock(CertificateSubmissionValidator.class);

        WorkflowSessionService svc =
                new WorkflowSessionService(
                        workflowSessionRepository,
                        workflowParticipantRepository,
                        storedFileRepository,
                        userRepository,
                        storageProvider,
                        objectMapper,
                        applicationProperties,
                        realEncryption,
                        validator,
                        licenseService,
                        pdfDocumentFactory,
                        eventPublisher,
                        mock(SigningAppearanceService.class),
                        mock(org.springframework.transaction.PlatformTransactionManager.class));

        User user = user("dave");
        WorkflowParticipant participant = pendingParticipant(user);
        sessionWithParticipant("s7", participant);
        when(workflowParticipantRepository.save(any())).thenAnswer(i -> i.getArgument(0));

        byte[] p12Bytes;
        try (var in = getClass().getResourceAsStream("/test-certs/valid-test.p12")) {
            assertThat(in).as("valid-test.p12 fixture present").isNotNull();
            p12Bytes = in.readAllBytes();
        }

        SignDocumentRequest req = new SignDocumentRequest();
        req.setCertType("PKCS12");
        req.setPassword("changeit");
        req.setP12File(
                new MockMultipartFile(
                        "p12File", "valid-test.p12", "application/x-pkcs12", p12Bytes));

        svc.signDocument("s7", user, req);

        ArgumentCaptor<WorkflowParticipant> captor =
                ArgumentCaptor.forClass(WorkflowParticipant.class);
        verify(workflowParticipantRepository).save(captor.capture());

        @SuppressWarnings("unchecked")
        Map<String, Object> cert =
                (Map<String, Object>)
                        captor.getValue().getParticipantMetadata().get("certificateSubmission");
        String storedKeystore = (String) cert.get("p12Keystore");

        // 1. Stored keystore is encrypted (enc: prefix), not plaintext base64.
        assertThat(storedKeystore).startsWith(MetadataEncryptionService.ENC_PREFIX);
        assertThat(storedKeystore)
                .as("must not be the plain base64 of the keystore")
                .isNotEqualTo(java.util.Base64.getEncoder().encodeToString(p12Bytes));

        // 2. The raw keystore bytes must not appear anywhere in the stored value.
        assertThat(storedKeystore)
                .doesNotContain(java.util.Base64.getEncoder().encodeToString(p12Bytes));

        // 3. It round-trips back to the exact original keystore bytes.
        assertThat(realEncryption.decryptBytes(storedKeystore)).isEqualTo(p12Bytes);
    }

    @Test
    void signDocument_preservesExistingParticipantMetadata() {
        User user = user("carol");
        WorkflowParticipant participant = pendingParticipant(user);
        Map<String, Object> existing = new HashMap<>();
        existing.put("showLogo", true);
        existing.put("pageNumber", 1);
        participant.setParticipantMetadata(existing);
        sessionWithParticipant("s3", participant);

        when(metadataEncryptionService.encrypt(any())).thenReturn("enc:pw");
        when(workflowParticipantRepository.save(any())).thenAnswer(i -> i.getArgument(0));

        SignDocumentRequest req = new SignDocumentRequest();
        req.setCertType("SERVER");

        service.signDocument("s3", user, req);

        ArgumentCaptor<WorkflowParticipant> captor =
                ArgumentCaptor.forClass(WorkflowParticipant.class);
        verify(workflowParticipantRepository).save(captor.capture());

        Map<String, Object> meta = captor.getValue().getParticipantMetadata();
        // Owner-configured appearance settings must survive the sign operation
        assertThat(meta.get("showLogo")).isEqualTo(true);
        assertThat(meta.get("pageNumber")).isEqualTo(1);
        assertThat(meta).containsKey("certificateSubmission");
    }

    // -------------------------------------------------------------------------
    // signDocument — guard conditions
    // -------------------------------------------------------------------------

    @Test
    void signDocument_throwsConflict_whenAlreadySigned() {
        User user = user("dave");
        WorkflowParticipant participant = pendingParticipant(user);
        participant.setStatus(ParticipantStatus.SIGNED);
        sessionWithParticipant("s4", participant);

        SignDocumentRequest req = new SignDocumentRequest();
        req.setCertType("SERVER");

        assertThatThrownBy(() -> service.signDocument("s4", user, req))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);

        verify(workflowParticipantRepository, never()).save(any());
    }

    @Test
    void signDocument_throwsConflict_whenAlreadyDeclined() {
        User user = user("eve");
        WorkflowParticipant participant = pendingParticipant(user);
        participant.setStatus(ParticipantStatus.DECLINED);
        sessionWithParticipant("s5", participant);

        SignDocumentRequest req = new SignDocumentRequest();
        req.setCertType("SERVER");

        assertThatThrownBy(() -> service.signDocument("s5", user, req))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);

        verify(workflowParticipantRepository, never()).save(any());
    }

    @Test
    void signDocument_throwsForbidden_whenUserIsNotParticipant() {
        User owner = user("frank");
        owner.setId(1L);
        User intruder = user("intruder");
        intruder.setId(2L);
        WorkflowParticipant participant = pendingParticipant(owner);
        sessionWithParticipant("s6", participant);

        SignDocumentRequest req = new SignDocumentRequest();
        req.setCertType("SERVER");

        assertThatThrownBy(() -> service.signDocument("s6", intruder, req))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);

        verify(workflowParticipantRepository, never()).save(any());
    }

    // -------------------------------------------------------------------------
    // createSession — validation guards
    // -------------------------------------------------------------------------

    private void stubSigningEnabled() {
        Storage storage = mock(Storage.class);
        Signing signing = mock(Signing.class);
        when(applicationProperties.getStorage()).thenReturn(storage);
        when(storage.isEnabled()).thenReturn(true);
        when(storage.getSigning()).thenReturn(signing);
        when(signing.isEnabled()).thenReturn(true);
    }

    @Test
    void createSession_nullFile_throwsBadRequest() {
        WorkflowCreationRequest request = new WorkflowCreationRequest();
        request.setWorkflowType(WorkflowType.SIGNING);

        assertThatThrownBy(() -> service.createSession(user("owner"), null, request))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void createSession_emptyFile_throwsBadRequest() {
        MockMultipartFile empty =
                new MockMultipartFile("file", "test.pdf", "application/pdf", new byte[0]);
        WorkflowCreationRequest request = new WorkflowCreationRequest();
        request.setWorkflowType(WorkflowType.SIGNING);

        assertThatThrownBy(() -> service.createSession(user("owner"), empty, request))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void createSession_nullWorkflowType_throwsBadRequest() {
        MockMultipartFile file =
                new MockMultipartFile("file", "test.pdf", "application/pdf", new byte[] {1});
        WorkflowCreationRequest request = new WorkflowCreationRequest();
        request.setWorkflowType(null);

        assertThatThrownBy(() -> service.createSession(user("owner"), file, request))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void createSession_validRequest_sessionSavedWithOwnerAndInProgressStatus() throws IOException {
        User owner = user("alice");
        MockMultipartFile file =
                new MockMultipartFile("file", "doc.pdf", "application/pdf", new byte[] {1, 2});
        WorkflowCreationRequest request = new WorkflowCreationRequest();
        request.setWorkflowType(WorkflowType.SIGNING);
        request.setParticipantEmails(List.of("signer@example.test"));
        when(pdfDocumentFactory.load(
                        any(org.springframework.web.multipart.MultipartFile.class), eq(true)))
                .thenAnswer(
                        invocation -> {
                            var document = new org.apache.pdfbox.pdmodel.PDDocument();
                            document.addPage(new org.apache.pdfbox.pdmodel.PDPage());
                            return document;
                        });
        request.setDocumentName("My Doc");

        StoredObject storedObject =
                StoredObject.builder()
                        .storageKey("key-1")
                        .originalFilename("doc.pdf")
                        .contentType("application/pdf")
                        .sizeBytes(2L)
                        .build();
        when(storageProvider.store(any(), any())).thenReturn(storedObject);

        StoredFile savedFile = new StoredFile();
        when(storedFileRepository.save(any())).thenReturn(savedFile);

        WorkflowSession savedSession = new WorkflowSession();
        savedSession.setSessionId("s-abc");
        savedSession.setParticipants(new ArrayList<>());
        when(workflowSessionRepository.save(any())).thenReturn(savedSession);

        WorkflowSession result = service.createSession(owner, file, request);

        ArgumentCaptor<WorkflowSession> captor = ArgumentCaptor.forClass(WorkflowSession.class);
        verify(workflowSessionRepository).save(captor.capture());
        assertThat(captor.getValue().getOwner()).isEqualTo(owner);
        assertThat(captor.getValue().getStatus()).isEqualTo(WorkflowStatus.IN_PROGRESS);
        assertThat(result).isNotNull();
    }

    @Test
    void createSession_recordsDigestOfUploadedDocument() throws Exception {
        byte[] content = {1, 2};
        MockMultipartFile file =
                new MockMultipartFile("file", "doc.pdf", "application/pdf", content);
        WorkflowCreationRequest request = new WorkflowCreationRequest();
        request.setWorkflowType(WorkflowType.SIGNING);
        request.setParticipantEmails(List.of("signer@example.test"));
        request.setWorkflowMetadata("{}");
        Map<String, Object> supplied = new HashMap<>();
        supplied.put("showLogo", true);
        supplied.put("originalSha256", "0000");
        when(objectMapper.readValue("{}", Map.class)).thenReturn(supplied);
        when(pdfDocumentFactory.load(
                        any(org.springframework.web.multipart.MultipartFile.class), eq(true)))
                .thenAnswer(
                        invocation -> {
                            var document = new org.apache.pdfbox.pdmodel.PDDocument();
                            document.addPage(new org.apache.pdfbox.pdmodel.PDPage());
                            return document;
                        });
        when(storageProvider.store(any(), any()))
                .thenReturn(
                        StoredObject.builder()
                                .storageKey("key-1")
                                .originalFilename("doc.pdf")
                                .contentType("application/pdf")
                                .sizeBytes(2L)
                                .build());
        when(storedFileRepository.save(any())).thenReturn(new StoredFile());
        WorkflowSession savedSession = new WorkflowSession();
        savedSession.setParticipants(new ArrayList<>());
        when(workflowSessionRepository.save(any())).thenReturn(savedSession);

        service.createSession(user("alice"), file, request);

        ArgumentCaptor<WorkflowSession> captor = ArgumentCaptor.forClass(WorkflowSession.class);
        verify(workflowSessionRepository).save(captor.capture());
        assertThat(captor.getValue().getWorkflowMetadata())
                .containsEntry("showLogo", true)
                .containsEntry(
                        "originalSha256",
                        HexFormat.of()
                                .formatHex(MessageDigest.getInstance("SHA-256").digest(content)));
    }

    @Test
    void createSession_documentNameFromRequest() throws IOException {
        User owner = user("alice");
        MockMultipartFile file =
                new MockMultipartFile("file", "original.pdf", "application/pdf", new byte[] {1});
        WorkflowCreationRequest request = new WorkflowCreationRequest();
        request.setWorkflowType(WorkflowType.SIGNING);
        request.setParticipantEmails(List.of("signer@example.test"));
        when(pdfDocumentFactory.load(
                        any(org.springframework.web.multipart.MultipartFile.class), eq(true)))
                .thenAnswer(
                        invocation -> {
                            var document = new org.apache.pdfbox.pdmodel.PDDocument();
                            document.addPage(new org.apache.pdfbox.pdmodel.PDPage());
                            return document;
                        });
        request.setDocumentName("Custom Name");

        when(storageProvider.store(any(), any()))
                .thenReturn(
                        StoredObject.builder()
                                .storageKey("k")
                                .originalFilename("original.pdf")
                                .contentType("application/pdf")
                                .sizeBytes(1L)
                                .build());
        when(storedFileRepository.save(any())).thenReturn(new StoredFile());

        WorkflowSession savedSession = new WorkflowSession();
        savedSession.setSessionId("s-1");
        savedSession.setParticipants(new ArrayList<>());
        when(workflowSessionRepository.save(any())).thenReturn(savedSession);

        service.createSession(owner, file, request);

        ArgumentCaptor<WorkflowSession> captor = ArgumentCaptor.forClass(WorkflowSession.class);
        verify(workflowSessionRepository).save(captor.capture());
        assertThat(captor.getValue().getDocumentName()).isEqualTo("Custom Name");
    }

    @Test
    void createSession_documentNameFallsBackToOriginalFilename() throws IOException {
        User owner = user("alice");
        MockMultipartFile file =
                new MockMultipartFile("file", "uploaded.pdf", "application/pdf", new byte[] {1});
        WorkflowCreationRequest request = new WorkflowCreationRequest();
        request.setWorkflowType(WorkflowType.SIGNING);
        request.setParticipantEmails(List.of("signer@example.test"));
        when(pdfDocumentFactory.load(
                        any(org.springframework.web.multipart.MultipartFile.class), eq(true)))
                .thenAnswer(
                        invocation -> {
                            var document = new org.apache.pdfbox.pdmodel.PDDocument();
                            document.addPage(new org.apache.pdfbox.pdmodel.PDPage());
                            return document;
                        });
        request.setDocumentName(null);

        when(storageProvider.store(any(), any()))
                .thenReturn(
                        StoredObject.builder()
                                .storageKey("k")
                                .originalFilename("uploaded.pdf")
                                .contentType("application/pdf")
                                .sizeBytes(1L)
                                .build());
        when(storedFileRepository.save(any())).thenReturn(new StoredFile());

        WorkflowSession savedSession = new WorkflowSession();
        savedSession.setSessionId("s-2");
        savedSession.setParticipants(new ArrayList<>());
        when(workflowSessionRepository.save(any())).thenReturn(savedSession);

        service.createSession(owner, file, request);

        ArgumentCaptor<WorkflowSession> captor = ArgumentCaptor.forClass(WorkflowSession.class);
        verify(workflowSessionRepository).save(captor.capture());
        assertThat(captor.getValue().getDocumentName()).isEqualTo("uploaded.pdf");
    }

    @Test
    void createSession_invitesEveryParticipantOnceSaved() throws IOException {
        MockMultipartFile file =
                new MockMultipartFile("file", "doc.pdf", "application/pdf", new byte[] {1});
        WorkflowCreationRequest request = new WorkflowCreationRequest();
        request.setWorkflowType(WorkflowType.SIGNING);
        request.setParticipantUserIds(List.of(20L));
        request.setParticipantEmails(List.of("guest@example.com"));
        when(pdfDocumentFactory.load(
                        any(org.springframework.web.multipart.MultipartFile.class), eq(true)))
                .thenAnswer(
                        invocation -> {
                            var document = new org.apache.pdfbox.pdmodel.PDDocument();
                            document.addPage(new org.apache.pdfbox.pdmodel.PDPage());
                            return document;
                        });

        when(storageProvider.store(any(), any()))
                .thenReturn(
                        StoredObject.builder()
                                .storageKey("k")
                                .originalFilename("doc.pdf")
                                .contentType("application/pdf")
                                .sizeBytes(1L)
                                .build());
        when(storedFileRepository.save(any())).thenReturn(new StoredFile());
        WorkflowSession savedSession = new WorkflowSession();
        savedSession.setSessionId("s-3");
        savedSession.setParticipants(new ArrayList<>());
        when(workflowSessionRepository.save(any())).thenReturn(savedSession);
        when(userRepository.findById(20L)).thenReturn(Optional.of(user("bob@example.com")));
        AtomicLong ids = new AtomicLong(100L);
        when(workflowParticipantRepository.save(any()))
                .thenAnswer(
                        i -> {
                            WorkflowParticipant saved = i.getArgument(0);
                            saved.setId(ids.getAndIncrement());
                            return saved;
                        });

        service.createSession(user("alice"), file, request);

        verify(eventPublisher).publishEvent(new SigningInvitationEvent("s-3", List.of(100L, 101L)));
    }

    // -------------------------------------------------------------------------
    // getSessionForOwner
    // -------------------------------------------------------------------------

    @Test
    void getSessionForOwner_ownerMatch_returnsSession() {
        User owner = user("alice");
        owner.setId(1L);
        WorkflowSession session = new WorkflowSession();
        session.setSessionId("s1");
        session.setOwner(owner);
        when(workflowSessionRepository.findBySessionId("s1")).thenReturn(Optional.of(session));

        WorkflowSession result = service.getSessionForOwner("s1", owner);

        assertThat(result).isSameAs(session);
    }

    @Test
    void getSessionForOwner_sessionNotFound_throwsNotFound() {
        when(workflowSessionRepository.findBySessionId("missing")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.getSessionForOwner("missing", user("alice")))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void getSessionForOwner_wrongOwner_throwsForbidden() {
        User owner = user("alice");
        owner.setId(1L);
        User intruder = user("bob");
        intruder.setId(2L);

        WorkflowSession session = new WorkflowSession();
        session.setSessionId("s2");
        session.setOwner(owner);
        when(workflowSessionRepository.findBySessionId("s2")).thenReturn(Optional.of(session));

        assertThatThrownBy(() -> service.getSessionForOwner("s2", intruder))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    // -------------------------------------------------------------------------
    // deleteSession
    // -------------------------------------------------------------------------

    @Test
    void deleteSession_ownerAuthorized_deletesSession() {
        User owner = user("alice");
        owner.setId(1L);
        WorkflowSession session = new WorkflowSession();
        session.setSessionId("s3");
        session.setOwner(owner);
        when(workflowSessionRepository.findBySessionIdForUpdate("s3"))
                .thenReturn(Optional.of(session));

        service.deleteSession("s3", owner);

        verify(workflowSessionRepository).delete(session);
        // session.save() must NOT be called — that would UPDATE original_file_id to NULL,
        // violating the NOT NULL constraint; the row is simply deleted instead
        verify(workflowSessionRepository, never()).save(any());
    }

    @Test
    void deleteSession_withBothFiles_nullsBackRefsAndDeletesInOrder() {
        User owner = user("alice");
        owner.setId(1L);

        StoredFile originalFile = new StoredFile();
        originalFile.setStorageKey("key-orig");
        StoredFile processedFile = new StoredFile();
        processedFile.setStorageKey("key-proc");

        WorkflowSession session = new WorkflowSession();
        session.setSessionId("s3b");
        session.setOwner(owner);
        session.setOriginalFile(originalFile);
        session.setProcessedFile(processedFile);
        when(workflowSessionRepository.findBySessionIdForUpdate("s3b"))
                .thenReturn(Optional.of(session));

        service.deleteSession("s3b", owner);

        // Only the back-reference (StoredFile → session) must be nulled; session.originalFile
        // is NOT nulled because that would emit UPDATE original_file_id=NULL (NOT NULL violation)
        assertThat(originalFile.getWorkflowSession()).isNull();
        assertThat(processedFile.getWorkflowSession()).isNull();

        // Order: save StoredFiles (clear back-refs) → delete session → delete StoredFile rows
        InOrder inOrder = inOrder(workflowSessionRepository, storedFileRepository);
        inOrder.verify(storedFileRepository).save(originalFile);
        inOrder.verify(storedFileRepository).save(processedFile);
        inOrder.verify(workflowSessionRepository).delete(session);
        inOrder.verify(storedFileRepository).delete(originalFile);
        inOrder.verify(storedFileRepository).delete(processedFile);
    }

    @Test
    void deleteSession_cancelledSession_deletesFilesAndSession() throws Exception {
        User owner = user("alice");
        owner.setId(1L);
        WorkflowSession session = new WorkflowSession();
        session.setSessionId("cancelled");
        session.setOwner(owner);
        session.setStatus(WorkflowStatus.CANCELLED);
        StoredFile original = new StoredFile();
        original.setStorageKey("cancelled-original");
        original.setWorkflowSession(session);
        session.setOriginalFile(original);
        when(workflowSessionRepository.findBySessionIdForUpdate("cancelled"))
                .thenReturn(Optional.of(session));

        service.deleteSession("cancelled", owner);

        verify(storageProvider).delete("cancelled-original");
        assertThat(original.getWorkflowSession()).isNull();
        verify(workflowSessionRepository).delete(session);
        verify(storedFileRepository).delete(original);
        verify(workflowSessionRepository, never()).save(any());
    }

    @Test
    void deleteSession_finalizedSession_throwsBadRequest() {
        User owner = user("alice");
        owner.setId(1L);

        WorkflowSession session = new WorkflowSession();
        session.setSessionId("s3c");
        session.setOwner(owner);
        session.setFinalized(true);
        when(workflowSessionRepository.findBySessionIdForUpdate("s3c"))
                .thenReturn(Optional.of(session));

        assertThatThrownBy(() -> service.deleteSession("s3c", owner))
                .isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("Cannot delete a finalized session")
                .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);

        verify(workflowSessionRepository, never()).delete(any());
        verifyNoInteractions(storageProvider, storedFileRepository);
    }

    @Test
    void deleteSession_storageErrorOnOriginalFile_stillDeletesSession() throws Exception {
        User owner = user("alice");
        owner.setId(1L);

        StoredFile originalFile = new StoredFile();
        originalFile.setStorageKey("key-orig");

        WorkflowSession session = new WorkflowSession();
        session.setSessionId("s4");
        session.setOwner(owner);
        session.setOriginalFile(originalFile);
        when(workflowSessionRepository.findBySessionIdForUpdate("s4"))
                .thenReturn(Optional.of(session));
        doThrow(new RuntimeException("storage unavailable"))
                .when(storageProvider)
                .delete("key-orig");

        service.deleteSession("s4", owner);

        // Storage failure is non-fatal — back-ref is still cleared and DB records still deleted
        verify(storedFileRepository).save(originalFile); // back-ref cleared
        verify(workflowSessionRepository).delete(session);
        verify(storedFileRepository).delete(originalFile);
    }

    @Test
    void deleteSession_cancelledSessionNotOwner_throwsForbidden() {
        User owner = user("alice");
        owner.setId(1L);
        User other = user("bob");
        other.setId(2L);

        WorkflowSession session = new WorkflowSession();
        session.setSessionId("s5");
        session.setOwner(owner);
        session.setStatus(WorkflowStatus.CANCELLED);
        when(workflowSessionRepository.findBySessionIdForUpdate("s5"))
                .thenReturn(Optional.of(session));

        assertThatThrownBy(() -> service.deleteSession("s5", other))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);

        verify(workflowSessionRepository, never()).delete(any());
    }

    // -------------------------------------------------------------------------
    // listUserSessions
    // -------------------------------------------------------------------------

    @Test
    void listUserSessions_returnsAllSessionsForOwner() {
        User owner = user("alice");
        WorkflowSession s1 = new WorkflowSession();
        WorkflowSession s2 = new WorkflowSession();
        when(workflowSessionRepository.findByOwnerOrderByCreatedAtDesc(owner))
                .thenReturn(List.of(s1, s2));

        List<WorkflowSession> result = service.listUserSessions(owner);

        assertThat(result).containsExactly(s1, s2);
    }

    @Test
    void listUserSessions_noSessions_returnsEmptyList() {
        User owner = user("alice");
        when(workflowSessionRepository.findByOwnerOrderByCreatedAtDesc(owner))
                .thenReturn(List.of());

        assertThat(service.listUserSessions(owner)).isEmpty();
    }

    // -------------------------------------------------------------------------
    // revoked encryption keys (storage encryption kill switch)
    // -------------------------------------------------------------------------

    @Test
    void getOriginalFile_revokedEncryptionKey_isForbiddenNotServerError() throws Exception {
        WorkflowSession session = new WorkflowSession();
        StoredFile original = new StoredFile();
        original.setStorageKey("1/original");
        session.setOriginalFile(original);
        when(workflowSessionRepository.findBySessionId("s1")).thenReturn(Optional.of(session));
        when(storageProvider.load("1/original"))
                .thenThrow(new StorageKeyRevokedException("key disabled"));

        assertThatThrownBy(() -> service.getOriginalFile("s1"))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(
                        e ->
                                assertThat(((ResponseStatusException) e).getStatusCode())
                                        .isEqualTo(HttpStatus.FORBIDDEN));
    }

    @Test
    void getSignRequestDocument_revokedEncryptionKey_isForbiddenNotServerError() throws Exception {
        User participantUser = user("bob");
        WorkflowSession session = sessionWithParticipant("s2", pendingParticipant(participantUser));
        StoredFile original = new StoredFile();
        original.setStorageKey("1/sign-me");
        session.setOriginalFile(original);
        when(storageProvider.load("1/sign-me"))
                .thenThrow(new StorageKeyRevokedException("key disabled"));

        // This path wraps the read in catch(IOException) -> 500; the revocation must not be
        // swallowed by it, because StorageKeyRevokedException IS an IOException.
        assertThatThrownBy(() -> service.getSignRequestDocument("s2", participantUser))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(
                        e ->
                                assertThat(((ResponseStatusException) e).getStatusCode())
                                        .isEqualTo(HttpStatus.FORBIDDEN));
    }
}
