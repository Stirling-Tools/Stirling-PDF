package stirling.software.proprietary.workflow.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.server.ResponseStatusException;

import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.storage.model.ShareAccessRole;
import stirling.software.proprietary.workflow.dto.ParticipantResponse;
import stirling.software.proprietary.workflow.dto.SignatureSubmissionRequest;
import stirling.software.proprietary.workflow.dto.WetSignatureMetadata;
import stirling.software.proprietary.workflow.dto.WorkflowSessionResponse;
import stirling.software.proprietary.workflow.model.ParticipantStatus;
import stirling.software.proprietary.workflow.model.WorkflowParticipant;
import stirling.software.proprietary.workflow.model.WorkflowSession;
import stirling.software.proprietary.workflow.model.WorkflowStatus;
import stirling.software.proprietary.workflow.notification.SigningResponseEvent;
import stirling.software.proprietary.workflow.repository.WorkflowParticipantRepository;
import stirling.software.proprietary.workflow.service.CertificateSubmissionValidator;
import stirling.software.proprietary.workflow.service.MetadataEncryptionService;
import stirling.software.proprietary.workflow.service.WorkflowSessionService;

import tools.jackson.databind.ObjectMapper;

// Covers the participant-facing token endpoints not in WorkflowParticipantValidateCertificateTest.
@ExtendWith(MockitoExtension.class)
class WorkflowParticipantControllerMoreTest {

    @Mock private WorkflowSessionService workflowSessionService;
    @Mock private WorkflowParticipantRepository participantRepository;
    @Mock private MetadataEncryptionService metadataEncryptionService;
    @Mock private CertificateSubmissionValidator certificateSubmissionValidator;
    @Mock private ApplicationEventPublisher eventPublisher;

    private WorkflowParticipantController controller;

    private static final String TOKEN = "share-token-abc";

    @BeforeEach
    void setUp() {
        org.mockito.Mockito.lenient()
                .doCallRealMethod()
                .when(workflowSessionService)
                .ensureParticipantCanRespond(org.mockito.ArgumentMatchers.any());
        controller =
                new WorkflowParticipantController(
                        workflowSessionService,
                        participantRepository,
                        new ObjectMapper(),
                        metadataEncryptionService,
                        certificateSubmissionValidator,
                        eventPublisher);
    }

    private WorkflowSession activeSession() {
        User owner = new User();
        owner.setId(1L);
        owner.setUsername("owner");
        WorkflowSession s = new WorkflowSession();
        s.setSessionId("s1");
        s.setOwner(owner);
        s.setDocumentName("doc.pdf");
        s.setStatus(WorkflowStatus.IN_PROGRESS);
        s.setParticipants(new ArrayList<>());
        return s;
    }

    private WorkflowParticipant participant(ParticipantStatus status) {
        WorkflowParticipant p = new WorkflowParticipant();
        p.setId(5L);
        p.setEmail("p@example.com");
        p.setStatus(status);
        p.setAccessRole(ShareAccessRole.EDITOR);
        WorkflowSession s = activeSession();
        s.addParticipant(p);
        return p;
    }

    // -------------------------------------------------------------------------
    // getSessionByToken
    // -------------------------------------------------------------------------

    @Nested
    @DisplayName("getSessionByToken")
    class GetSessionByToken {

        @Test
        void invalidToken_throwsForbidden() {
            when(workflowSessionService.lockParticipantByToken("bad"))
                    .thenThrow(new ResponseStatusException(HttpStatus.FORBIDDEN));

            assertThatThrownBy(() -> controller.getSessionByToken("bad"))
                    .isInstanceOf(ResponseStatusException.class)
                    .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                    .isEqualTo(HttpStatus.FORBIDDEN);
        }

        @Test
        void pendingParticipant_marksViewedAndReturnsSession() {
            WorkflowParticipant p = participant(ParticipantStatus.PENDING);
            when(workflowSessionService.lockParticipantByToken(TOKEN)).thenReturn(p);

            ResponseEntity<WorkflowSessionResponse> response = controller.getSessionByToken(TOKEN);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            verify(workflowSessionService).updateParticipantStatus(5L, ParticipantStatus.VIEWED);
        }

        @Test
        void expiredParticipant_throwsForbidden() {
            WorkflowParticipant p = participant(ParticipantStatus.PENDING);
            p.setExpiresAt(java.time.LocalDateTime.now().minusDays(1));
            when(workflowSessionService.lockParticipantByToken(TOKEN)).thenReturn(p);

            assertThatThrownBy(() -> controller.getSessionByToken(TOKEN))
                    .isInstanceOf(ResponseStatusException.class)
                    .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                    .isEqualTo(HttpStatus.FORBIDDEN);
        }

        @Test
        void signedParticipant_doesNotUpdateStatus() {
            WorkflowParticipant p = participant(ParticipantStatus.SIGNED);
            when(workflowSessionService.lockParticipantByToken(TOKEN)).thenReturn(p);

            controller.getSessionByToken(TOKEN);

            verify(workflowSessionService, org.mockito.Mockito.never())
                    .updateParticipantStatus(
                            org.mockito.ArgumentMatchers.anyLong(),
                            org.mockito.ArgumentMatchers.any());
        }
    }

    // -------------------------------------------------------------------------
    // getParticipantDetails
    // -------------------------------------------------------------------------

    @Test
    @DisplayName("getParticipantDetails returns participant response")
    void getParticipantDetails_returnsResponse() {
        WorkflowParticipant p = participant(ParticipantStatus.VIEWED);
        when(participantRepository.findByShareToken(TOKEN)).thenReturn(Optional.of(p));

        ResponseEntity<ParticipantResponse> response = controller.getParticipantDetails(TOKEN);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody().getEmail()).isEqualTo("p@example.com");
    }

    @Test
    @DisplayName("getParticipantDetails invalid token throws 403")
    void getParticipantDetails_invalidToken() {
        when(participantRepository.findByShareToken("bad")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> controller.getParticipantDetails("bad"))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    // -------------------------------------------------------------------------
    // submitSignature
    // -------------------------------------------------------------------------

    @Nested
    @DisplayName("submitSignature")
    class SubmitSignature {

        private SignatureSubmissionRequest request(String token) {
            SignatureSubmissionRequest r = new SignatureSubmissionRequest();
            r.setParticipantToken(token);
            r.setCertType("SERVER");
            return r;
        }

        @Test
        void blankToken_throwsBadRequest() {
            SignatureSubmissionRequest r = new SignatureSubmissionRequest();
            r.setParticipantToken("  ");

            assertThatThrownBy(() -> controller.submitSignature(r))
                    .isInstanceOf(ResponseStatusException.class)
                    .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                    .isEqualTo(HttpStatus.BAD_REQUEST);
        }

        @Test
        void invalidToken_throwsForbidden() {
            when(workflowSessionService.lockParticipantByToken("bad"))
                    .thenThrow(new ResponseStatusException(HttpStatus.FORBIDDEN));

            assertThatThrownBy(() -> controller.submitSignature(request("bad")))
                    .isInstanceOf(ResponseStatusException.class)
                    .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                    .isEqualTo(HttpStatus.FORBIDDEN);
        }

        @Test
        void alreadyCompleted_throwsConflict() {
            WorkflowParticipant p = participant(ParticipantStatus.SIGNED);
            when(workflowSessionService.lockParticipantByToken(TOKEN)).thenReturn(p);

            assertThatThrownBy(() -> controller.submitSignature(request(TOKEN)))
                    .isInstanceOf(ResponseStatusException.class)
                    .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                    .isEqualTo(HttpStatus.CONFLICT);
            verifyNoInteractions(eventPublisher);
        }

        @Test
        void inactiveSession_throwsConflict() {
            WorkflowParticipant p = participant(ParticipantStatus.PENDING);
            p.getWorkflowSession().setFinalized(true); // isActive() false
            when(workflowSessionService.lockParticipantByToken(TOKEN)).thenReturn(p);

            assertThatThrownBy(() -> controller.submitSignature(request(TOKEN)))
                    .isInstanceOf(ResponseStatusException.class)
                    .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                    .isEqualTo(HttpStatus.CONFLICT);
        }

        @Test
        void serverCert_savesParticipantSigned() {
            WorkflowParticipant p = participant(ParticipantStatus.PENDING);
            when(workflowSessionService.lockParticipantByToken(TOKEN)).thenReturn(p);
            when(metadataEncryptionService.encrypt(org.mockito.ArgumentMatchers.any()))
                    .thenReturn("enc");
            when(participantRepository.save(org.mockito.ArgumentMatchers.any()))
                    .thenAnswer(i -> i.getArgument(0));

            ResponseEntity<ParticipantResponse> response =
                    controller.submitSignature(request(TOKEN));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(p.getStatus()).isEqualTo(ParticipantStatus.SIGNED);
            verify(eventPublisher).publishEvent(new SigningResponseEvent(5L, null));
        }

        @Test
        void placedMarks_areStoredWithTheSignature() {
            WorkflowParticipant p = participant(ParticipantStatus.PENDING);
            when(workflowSessionService.lockParticipantByToken(TOKEN)).thenReturn(p);
            when(metadataEncryptionService.encrypt(org.mockito.ArgumentMatchers.any()))
                    .thenReturn("enc");
            when(participantRepository.save(org.mockito.ArgumentMatchers.any()))
                    .thenAnswer(i -> i.getArgument(0));
            SignatureSubmissionRequest r = request(TOKEN);
            r.setWetSignaturesData(
                    "[{\"type\":\"image\",\"data\":\"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==\","
                            + "\"page\":0,\"x\":0.23,\"y\":0.57,\"width\":0.25,\"height\":0.06}]");

            controller.submitSignature(r);

            @SuppressWarnings("unchecked")
            List<WetSignatureMetadata> marks =
                    (List<WetSignatureMetadata>) p.getParticipantMetadata().get("wetSignatures");
            assertThat(marks).hasSize(1);
            assertThat(marks.get(0).getPage()).isZero();
            assertThat(marks.get(0).getX()).isEqualTo(0.23);
            assertThat(marks.get(0).getWidth()).isEqualTo(0.25);
            assertThat(p.getStatus()).isEqualTo(ParticipantStatus.SIGNED);
        }
    }

    // -------------------------------------------------------------------------
    // declineParticipation
    // -------------------------------------------------------------------------

    @Nested
    @DisplayName("declineParticipation")
    class DeclineParticipation {

        @Test
        void invalidToken_throwsForbidden() {
            when(workflowSessionService.lockParticipantByToken("bad"))
                    .thenThrow(new ResponseStatusException(HttpStatus.FORBIDDEN));

            assertThatThrownBy(() -> controller.declineParticipation("bad", null))
                    .isInstanceOf(ResponseStatusException.class)
                    .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                    .isEqualTo(HttpStatus.FORBIDDEN);
        }

        @Test
        void alreadyCompleted_throwsConflict() {
            WorkflowParticipant p = participant(ParticipantStatus.DECLINED);
            when(workflowSessionService.lockParticipantByToken(TOKEN)).thenReturn(p);

            assertThatThrownBy(() -> controller.declineParticipation(TOKEN, null))
                    .isInstanceOf(ResponseStatusException.class)
                    .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                    .isEqualTo(HttpStatus.CONFLICT);
        }

        @Test
        void withReason_setsDeclinedAndNotifies() {
            WorkflowParticipant p = participant(ParticipantStatus.PENDING);
            when(workflowSessionService.lockParticipantByToken(TOKEN)).thenReturn(p);
            when(participantRepository.save(org.mockito.ArgumentMatchers.any()))
                    .thenAnswer(i -> i.getArgument(0));

            ResponseEntity<ParticipantResponse> response =
                    controller.declineParticipation(TOKEN, "not me");

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(p.getStatus()).isEqualTo(ParticipantStatus.DECLINED);
            verify(workflowSessionService).addParticipantNotification(5L, "Declined: not me");
            verify(eventPublisher).publishEvent(new SigningResponseEvent(5L, "not me"));
        }

        @Test
        void withoutReason_usesDefaultNotification() {
            WorkflowParticipant p = participant(ParticipantStatus.PENDING);
            when(workflowSessionService.lockParticipantByToken(TOKEN)).thenReturn(p);
            when(participantRepository.save(org.mockito.ArgumentMatchers.any()))
                    .thenAnswer(i -> i.getArgument(0));

            controller.declineParticipation(TOKEN, null);

            verify(workflowSessionService).addParticipantNotification(5L, "Declined participation");
            verify(eventPublisher).publishEvent(new SigningResponseEvent(5L, null));
        }
    }

    // -------------------------------------------------------------------------
    // getDocument
    // -------------------------------------------------------------------------

    @Nested
    @DisplayName("getDocument")
    class GetDocument {

        @Test
        void rejectedToken_propagatesTheServiceStatus() throws Exception {
            when(workflowSessionService.getParticipantDocument("bad"))
                    .thenThrow(new ResponseStatusException(HttpStatus.FORBIDDEN));

            assertThatThrownBy(() -> controller.getDocument("bad"))
                    .isInstanceOf(ResponseStatusException.class)
                    .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                    .isEqualTo(HttpStatus.FORBIDDEN);
        }

        @Test
        void returnsTheServiceDocumentUnderItsFilename() throws Exception {
            when(workflowSessionService.getParticipantDocument(TOKEN))
                    .thenReturn(
                            new WorkflowSessionService.ParticipantDocument(
                                    new byte[] {1, 2, 3}, "doc_shared_signed.pdf"));

            ResponseEntity<byte[]> response = controller.getDocument(TOKEN);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(response.getBody()).containsExactly(1, 2, 3);
            assertThat(response.getHeaders().getFirst(HttpHeaders.CONTENT_DISPOSITION))
                    .contains("doc_shared_signed.pdf");
        }

        @Test
        void unreadableDocument_isServerError() throws Exception {
            when(workflowSessionService.getParticipantDocument(TOKEN))
                    .thenThrow(new IOException("disk gone"));

            assertThatThrownBy(() -> controller.getDocument(TOKEN))
                    .isInstanceOf(ResponseStatusException.class)
                    .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                    .isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }
}
