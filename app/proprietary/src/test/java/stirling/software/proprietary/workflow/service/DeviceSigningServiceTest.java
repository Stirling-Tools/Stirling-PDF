package stirling.software.proprietary.workflow.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.InputStream;
import java.security.KeyStore;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import stirling.software.common.service.PdfSigningService;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.workflow.dto.DeviceSignatureState;
import stirling.software.proprietary.workflow.dto.SignDocumentRequest;
import stirling.software.proprietary.workflow.model.ParticipantStatus;
import stirling.software.proprietary.workflow.model.WorkflowParticipant;
import stirling.software.proprietary.workflow.model.WorkflowSession;
import stirling.software.proprietary.workflow.repository.WorkflowParticipantRepository;

class DeviceSigningServiceTest {

    private static final byte[] BASE = {1, 2, 3};

    private WorkflowSessionService sessions;
    private PdfSigningService pdfSigning;
    private SigningFinalizationService finalization;
    private DeviceSigningService service;
    private WorkflowSession session;
    private WorkflowParticipant bob;
    private User bobUser;
    private String certificate;

    @BeforeEach
    void setUp() throws Exception {
        sessions = mock(WorkflowSessionService.class);
        pdfSigning = mock(PdfSigningService.class);
        finalization = mock(SigningFinalizationService.class);
        service =
                new DeviceSigningService(
                        sessions,
                        mock(WorkflowParticipantRepository.class),
                        pdfSigning,
                        mock(SigningAppearanceService.class),
                        finalization);
        KeyStore keystore = KeyStore.getInstance("PKCS12");
        try (InputStream in = getClass().getResourceAsStream("/test-certs/valid-test.p12")) {
            keystore.load(in, "testpass".toCharArray());
        }
        X509Certificate cert =
                (X509Certificate) keystore.getCertificate(keystore.aliases().nextElement());
        certificate = Base64.getEncoder().encodeToString(cert.getEncoded());

        bobUser = new User();
        bobUser.setId(7L);
        bob = new WorkflowParticipant();
        bob.setId(2L);
        bob.setUser(bobUser);
        bob.setStatus(ParticipantStatus.SIGNED);
        SignDocumentRequest request = new SignDocumentRequest();
        request.setDeviceCertType("WINDOWS_STORE");
        request.setAlias("bob-key");
        request.setDeviceCertificate(certificate);
        bob.setParticipantMetadata(
                new HashMap<>(
                        Map.of("certificateSubmission", DeviceSigningService.submission(request))));
        session = new WorkflowSession();
        session.setSessionId("s1");
        session.setOwner(new User());
        session.setParticipants(new ArrayList<>(List.of(bob)));
        session.setWorkflowMetadata(new HashMap<>());
        DeviceSigningService.awaitDevice(session, bob.getId(), 1);
        when(sessions.lockSession("s1")).thenReturn(session);
        when(sessions.readProcessedFile(session)).thenReturn(BASE);
    }

    @Test
    void theSubmissionKeepsOnlyPublicDetailsOfTheDeviceKey() {
        Map<?, ?> submission =
                (Map<?, ?>) bob.getParticipantMetadata().get("certificateSubmission");
        assertThat(DeviceSigningService.isDevice(submission)).isTrue();
        assertThat(submission.size()).isEqualTo(5);
        assertThat(submission.containsKey("certificate")).isTrue();
        assertThat(submission.containsKey("password")).isFalse();
        assertThat(DeviceSigningService.deviceKeyFor(session, bob))
                .containsEntry("deviceCertType", "WINDOWS_STORE")
                .containsEntry("alias", "bob-key")
                .containsKey("sha256")
                .doesNotContainKey("certificate");
    }

    @Test
    void aKeyNotOnADeviceIsRefusedAtSubmit() {
        SignDocumentRequest request = new SignDocumentRequest();
        request.setDeviceCertType("PKCS12");
        request.setDeviceCertificate(certificate);
        assertThatThrownBy(() -> DeviceSigningService.submission(request))
                .isInstanceOf(ResponseStatusException.class);
        request.setDeviceCertType(null);
        assertThatThrownBy(() -> DeviceSigningService.submission(request))
                .isInstanceOf(ResponseStatusException.class);
    }

    @Test
    void completingWithoutPreparingIsRefused() {
        assertThatThrownBy(() -> service.complete("s1", bobUser, new byte[] {9}, new byte[] {1}))
                .isInstanceOfSatisfying(
                        ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
    }

    @Test
    void aPreparedDocumentOtherThanTheOneIssuedIsRefused() throws Exception {
        byte[] prepared = {1, 2, 3, 4};
        when(pdfSigning.prepareDeviceSignature(eq(BASE), any(), any())).thenReturn(prepared);
        service.prepare("s1", bobUser);

        assertThatThrownBy(
                        () ->
                                service.complete(
                                        "s1", bobUser, new byte[] {1, 2, 3, 5}, new byte[] {1}))
                .isInstanceOf(ResponseStatusException.class);
        verify(pdfSigning, never()).embedDeviceSignature(any(), any(), any());
    }

    @Test
    void aDocumentSignedByAnotherDeviceInTheMeantimeMustBePreparedAgain() throws Exception {
        byte[] prepared = {1, 2, 3, 4};
        when(pdfSigning.prepareDeviceSignature(eq(BASE), any(), any())).thenReturn(prepared);
        service.prepare("s1", bobUser);
        when(sessions.readProcessedFile(session)).thenReturn(new byte[] {1, 2, 3, 9});

        assertThatThrownBy(() -> service.complete("s1", bobUser, prepared, new byte[] {1}))
                .isInstanceOfSatisfying(
                        ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
    }

    @Test
    void theLastDeviceSignatureFinalizesTheSession() throws Exception {
        byte[] prepared = {1, 2, 3, 4};
        byte[] signed = {1, 2, 3, 4, 5};
        when(pdfSigning.prepareDeviceSignature(eq(BASE), any(), any())).thenReturn(prepared);
        when(pdfSigning.embedDeviceSignature(eq(prepared), any(), any())).thenReturn(signed);
        service.prepare("s1", bobUser);

        assertThat(service.complete("s1", bobUser, prepared, new byte[] {1})).isTrue();
        verify(sessions).replaceProcessedFile(session, signed);
        verify(finalization).clearSensitiveMetadata(session);
        verify(sessions).finalizeSession("s1", session.getOwner());
        assertThat(DeviceSigningService.awaiting(session)).isFalse();
    }

    @Test
    void closingWithoutTheDeviceRecordsWhoseSignatureIsMissing() throws Exception {
        assertThat(DeviceSigningService.stateOf(session, bob))
                .isEqualTo(DeviceSignatureState.PENDING);
        when(sessions.lockActiveSessionForOwner("s1", session.getOwner())).thenReturn(session);

        assertThat(service.finishWithout("s1", session.getOwner())).isEqualTo(BASE);

        assertThat(DeviceSigningService.awaiting(session)).isFalse();
        assertThat(DeviceSigningService.stateOf(session, bob))
                .isEqualTo(DeviceSignatureState.OMITTED);
        verify(sessions).finalizeSession("s1", session.getOwner());
    }

    @Test
    void aSignatureThatDoesNotVerifyIsABadRequest() throws Exception {
        byte[] prepared = {1, 2, 3, 4};
        when(pdfSigning.prepareDeviceSignature(eq(BASE), any(), any())).thenReturn(prepared);
        when(pdfSigning.embedDeviceSignature(eq(prepared), any(), any()))
                .thenThrow(new IllegalArgumentException("not made with the declared certificate"));
        service.prepare("s1", bobUser);

        assertThatThrownBy(() -> service.complete("s1", bobUser, prepared, new byte[] {1}))
                .isInstanceOfSatisfying(
                        ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
        verify(sessions, never()).replaceProcessedFile(any(), any());
    }
}
