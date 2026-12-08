package stirling.software.proprietary.workflow.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static stirling.software.proprietary.testsupport.forka.AsUser.as;

import java.security.Principal;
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
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.InMemoryMultipartFile;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ResponseStatusException;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.workflow.dto.CertificateInfo;
import stirling.software.proprietary.workflow.dto.WorkflowCreationRequest;
import stirling.software.proprietary.workflow.model.WorkflowSession;
import stirling.software.proprietary.workflow.service.CertificateSubmissionValidator;
import stirling.software.proprietary.workflow.service.SigningSessionFinalizationService;
import stirling.software.proprietary.workflow.service.WorkflowSessionService;

// Direct handler invocations (no MockMvc) for SigningSessionController; previously 0% covered.
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class SigningSessionControllerTest {

    @Mock private WorkflowSessionService workflowSessionService;
    @Mock private UserService userService;
    @Mock private SigningSessionFinalizationService signingSessionFinalizationService;
    @Mock private CertificateSubmissionValidator certificateSubmissionValidator;

    private SigningSessionController controller;

    @BeforeEach
    void setUp() {
        controller =
                new SigningSessionController(
                        workflowSessionService,
                        userService,
                        signingSessionFinalizationService,
                        certificateSubmissionValidator);
    }

    private Principal principal(String name) {
        return () -> name;
    }

    private User user(String username) {
        User u = new User();
        u.setId(1L);
        u.setUsername(username);
        return u;
    }

    private WorkflowSession ownedSession(String id, User owner) {
        WorkflowSession s = new WorkflowSession();
        s.setSessionId(id);
        s.setOwner(owner);
        s.setDocumentName("doc.pdf");
        s.setParticipants(new ArrayList<>());
        return s;
    }

    // -------------------------------------------------------------------------
    // Unauthenticated (null principal) branches
    // -------------------------------------------------------------------------

    @Nested
    @DisplayName("null principal returns 401")
    class NullPrincipal {

        @Test
        void listSessions_unauthenticated() {
            assertThat(as(null, () -> controller.listSessions()).getStatusCode())
                    .isEqualTo(HttpStatus.UNAUTHORIZED);
        }

        @Test
        void getSession_unauthenticated() {
            assertThat(as(null, () -> controller.getSession("s1")).getStatusCode())
                    .isEqualTo(HttpStatus.UNAUTHORIZED);
        }

        @Test
        void deleteSession_unauthenticated() {
            assertThat(as(null, () -> controller.deleteSession("s1")).getStatusCode())
                    .isEqualTo(HttpStatus.UNAUTHORIZED);
        }

        @Test
        void addParticipants_unauthenticated() {
            assertThat(as(null, () -> controller.addParticipants("s1", List.of())).getStatusCode())
                    .isEqualTo(HttpStatus.UNAUTHORIZED);
        }

        @Test
        void getSessionPdf_unauthenticated() {
            assertThat(as(null, () -> controller.getSessionPdf("s1")).getStatusCode())
                    .isEqualTo(HttpStatus.UNAUTHORIZED);
        }

        @Test
        void listSignRequests_unauthenticated() {
            assertThat(as(null, () -> controller.listSignRequests()).getStatusCode())
                    .isEqualTo(HttpStatus.UNAUTHORIZED);
        }

        @Test
        void validateCertificate_unauthenticated() {
            assertThat(
                            as(
                                            null,
                                            () ->
                                                    controller.validateCertificate(
                                                            "P12", "pw", null, null, null, null))
                                    .getStatusCode())
                    .isEqualTo(HttpStatus.UNAUTHORIZED);
        }
    }

    // -------------------------------------------------------------------------
    // listSessions
    // -------------------------------------------------------------------------

    @Test
    @DisplayName("listSessions returns mapped responses")
    void listSessions_returnsResponses() {
        User owner = user("alice");
        when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));
        when(workflowSessionService.listUserSessions(owner))
                .thenReturn(List.of(ownedSession("s1", owner)));

        ResponseEntity<?> response = as(principal("alice"), () -> controller.listSessions());

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat((List<?>) response.getBody()).hasSize(1);
    }

    @Test
    @DisplayName("listSessions wraps service error as 500")
    void listSessions_serviceError_returns500() {
        when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user("alice")));
        when(workflowSessionService.listUserSessions(any()))
                .thenThrow(new RuntimeException("db down"));

        ResponseEntity<?> response = as(principal("alice"), () -> controller.listSessions());

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
    }

    // -------------------------------------------------------------------------
    // createSession
    // -------------------------------------------------------------------------

    @Nested
    @DisplayName("createSession")
    class CreateSession {

        @Test
        void unauthenticated_returns401() throws Exception {
            MultipartFile file = mock(MultipartFile.class);
            assertThat(
                            as(
                                            null,
                                            () ->
                                                    controller.createSession(
                                                            file, new WorkflowCreationRequest()))
                                    .getStatusCode())
                    .isEqualTo(HttpStatus.UNAUTHORIZED);
        }

        @Test
        void success_returnsOk() throws Exception {
            User owner = user("alice");
            MultipartFile file =
                    new InMemoryMultipartFile("file", "d.pdf", "application/pdf", new byte[] {1});
            WorkflowCreationRequest request = new WorkflowCreationRequest();
            WorkflowSession session = ownedSession("s1", owner);
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));
            when(workflowSessionService.createSession(eq(owner), eq(file), eq(request)))
                    .thenReturn(session);

            ResponseEntity<?> response =
                    as(principal("alice"), () -> controller.createSession(file, request));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        }

        @Test
        void serviceError_returns400() throws Exception {
            User owner = user("alice");
            MultipartFile file =
                    new InMemoryMultipartFile("file", "d.pdf", "application/pdf", new byte[] {1});
            WorkflowCreationRequest request = new WorkflowCreationRequest();
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));
            when(workflowSessionService.createSession(any(), any(), any()))
                    .thenThrow(new RuntimeException("bad"));

            ResponseEntity<?> response =
                    as(principal("alice"), () -> controller.createSession(file, request));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        }
    }

    // -------------------------------------------------------------------------
    // getSession
    // -------------------------------------------------------------------------

    @Nested
    @DisplayName("getSession")
    class GetSession {

        @Test
        void found_returnsOk() {
            User owner = user("alice");
            WorkflowSession session = ownedSession("s1", owner);
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));
            when(workflowSessionService.getSessionForOwner("s1", owner)).thenReturn(session);

            ResponseEntity<?> response = as(principal("alice"), () -> controller.getSession("s1"));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        }

        @Test
        void serviceThrows_returnsForbidden() {
            User owner = user("alice");
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));
            when(workflowSessionService.getSessionForOwner("s1", owner))
                    .thenThrow(new ResponseStatusException(HttpStatus.FORBIDDEN, "nope"));

            ResponseEntity<?> response = as(principal("alice"), () -> controller.getSession("s1"));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        }
    }

    // -------------------------------------------------------------------------
    // deleteSession
    // -------------------------------------------------------------------------

    @Nested
    @DisplayName("deleteSession")
    class DeleteSession {

        @Test
        void success_returns204() {
            User owner = user("alice");
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));

            ResponseEntity<?> response =
                    as(principal("alice"), () -> controller.deleteSession("s1"));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
            verify(workflowSessionService).deleteSession("s1", owner);
        }

        @Test
        void finalizedSession_preservesBadRequestAndReason() {
            User owner = user("alice");
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));
            doThrow(new ResponseStatusException(HttpStatus.BAD_REQUEST, "finalized"))
                    .when(workflowSessionService)
                    .deleteSession("s1", owner);

            ResponseEntity<?> response =
                    as(principal("alice"), () -> controller.deleteSession("s1"));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(response.getBody()).isEqualTo("finalized");
        }

        @Test
        void wrongOwner_preservesForbidden() {
            User owner = user("alice");
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));
            doThrow(new ResponseStatusException(HttpStatus.FORBIDDEN, "Not authorized"))
                    .when(workflowSessionService)
                    .deleteSession("s1", owner);

            ResponseEntity<?> response =
                    as(principal("alice"), () -> controller.deleteSession("s1"));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
            assertThat(response.getBody()).isEqualTo("Not authorized");
        }
    }

    // -------------------------------------------------------------------------
    // addParticipants / removeParticipant
    // -------------------------------------------------------------------------

    @Test
    @DisplayName("addParticipants returns updated session")
    void addParticipants_returnsOk() {
        User owner = user("alice");
        WorkflowSession session = ownedSession("s1", owner);
        when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));
        when(workflowSessionService.getSessionWithParticipantsForOwner("s1", owner))
                .thenReturn(session);

        ResponseEntity<?> response =
                as(principal("alice"), () -> controller.addParticipants("s1", List.of()));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        verify(workflowSessionService).addParticipants(eq("s1"), any(), eq(owner));
    }

    @Test
    @DisplayName("removeParticipant returns 204")
    void removeParticipant_returns204() {
        User owner = user("alice");
        when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));

        ResponseEntity<?> response =
                as(principal("alice"), () -> controller.removeParticipant("s1", 5L));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        verify(workflowSessionService).removeParticipant("s1", 5L, owner);
    }

    @Test
    @DisplayName("removeParticipant unauthenticated returns 401")
    void removeParticipant_unauthenticated() {
        assertThat(as(null, () -> controller.removeParticipant("s1", 5L)).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    @DisplayName("removeParticipant service error returns 403")
    void removeParticipant_serviceError() {
        User owner = user("alice");
        when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));
        doThrow(new ResponseStatusException(HttpStatus.NOT_FOUND, "x"))
                .when(workflowSessionService)
                .removeParticipant("s1", 5L, owner);

        assertThat(
                        as(principal("alice"), () -> controller.removeParticipant("s1", 5L))
                                .getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    // -------------------------------------------------------------------------
    // getSessionPdf
    // -------------------------------------------------------------------------

    @Test
    @DisplayName("getSessionPdf returns PDF bytes")
    void getSessionPdf_returnsBytes() throws Exception {
        User owner = user("alice");
        WorkflowSession session = ownedSession("s1", owner);
        when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));
        when(workflowSessionService.getSessionForOwner("s1", owner)).thenReturn(session);
        when(workflowSessionService.getOriginalFile("s1")).thenReturn(new byte[] {1, 2});

        ResponseEntity<byte[]> response =
                as(principal("alice"), () -> controller.getSessionPdf("s1"));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).containsExactly(1, 2);
    }

    @Test
    @DisplayName("getSessionPdf service error returns 403")
    void getSessionPdf_serviceError() throws Exception {
        User owner = user("alice");
        when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));
        when(workflowSessionService.getSessionForOwner("s1", owner))
                .thenThrow(new ResponseStatusException(HttpStatus.FORBIDDEN, "nope"));

        assertThat(as(principal("alice"), () -> controller.getSessionPdf("s1")).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    // -------------------------------------------------------------------------
    // finalizeSession
    // -------------------------------------------------------------------------

    @Nested
    @DisplayName("finalizeSession")
    class FinalizeSession {

        @Test
        void unauthenticated_returns401() throws Exception {
            assertThat(as(null, () -> controller.finalizeSession("s1")).getStatusCode())
                    .isEqualTo(HttpStatus.UNAUTHORIZED);
        }

        @Test
        void success_returnsSignedPdf() throws Exception {
            User owner = user("alice");
            WorkflowSession session = ownedSession("s1", owner);
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));
            when(signingSessionFinalizationService.finalizeSession("s1", owner))
                    .thenReturn(
                            new SigningSessionFinalizationService.FinalizedDocument(
                                    new byte[] {2, 3}, "signed.pdf"));

            ResponseEntity<byte[]> response =
                    as(principal("alice"), () -> controller.finalizeSession("s1"));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(response.getBody()).containsExactly(2, 3);
        }

        @Test
        void serviceError_returns500() throws Exception {
            User owner = user("alice");
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));
            when(signingSessionFinalizationService.finalizeSession("s1", owner))
                    .thenThrow(new RuntimeException("boom"));

            assertThat(
                            as(principal("alice"), () -> controller.finalizeSession("s1"))
                                    .getStatusCode())
                    .isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    // -------------------------------------------------------------------------
    // getSignedPdf
    // -------------------------------------------------------------------------

    @Nested
    @DisplayName("getSignedPdf")
    class GetSignedPdf {

        @Test
        void unauthenticated_returns401() {
            assertThat(as(null, () -> controller.getSignedPdf("s1")).getStatusCode())
                    .isEqualTo(HttpStatus.UNAUTHORIZED);
        }

        @Test
        void notFinalized_returns404() throws Exception {
            User owner = user("alice");
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));
            when(workflowSessionService.getProcessedFile("s1", owner)).thenReturn(null);

            assertThat(as(principal("alice"), () -> controller.getSignedPdf("s1")).getStatusCode())
                    .isEqualTo(HttpStatus.NOT_FOUND);
        }

        @Test
        void finalized_returnsBytes() throws Exception {
            User owner = user("alice");
            WorkflowSession session = ownedSession("s1", owner);
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(owner));
            when(workflowSessionService.getProcessedFile("s1", owner)).thenReturn(new byte[] {3});
            when(workflowSessionService.getSessionForOwner("s1", owner)).thenReturn(session);

            ResponseEntity<byte[]> response =
                    as(principal("alice"), () -> controller.getSignedPdf("s1"));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(response.getBody()).containsExactly(3);
        }
    }

    // -------------------------------------------------------------------------
    // listSignRequests / getSignRequestDetail / getSignRequestDocument
    // -------------------------------------------------------------------------

    @Test
    @DisplayName("listSignRequests returns service list")
    void listSignRequests_returnsList() {
        User user = user("alice");
        when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user));
        when(workflowSessionService.listSignRequests(user)).thenReturn(List.of());

        ResponseEntity<?> response = as(principal("alice"), () -> controller.listSignRequests());

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    @DisplayName("getSignRequestDetail returns detail")
    void getSignRequestDetail_returnsOk() {
        User user = user("alice");
        when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user));
        when(workflowSessionService.getSignRequestDetail("s1", user))
                .thenReturn(new stirling.software.proprietary.workflow.dto.SignRequestDetailDTO());

        ResponseEntity<?> response =
                as(principal("alice"), () -> controller.getSignRequestDetail("s1"));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    @DisplayName("getSignRequestDetail service error returns 403")
    void getSignRequestDetail_serviceError() {
        User user = user("alice");
        when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user));
        when(workflowSessionService.getSignRequestDetail("s1", user))
                .thenThrow(new ResponseStatusException(HttpStatus.FORBIDDEN, "x"));

        assertThat(
                        as(principal("alice"), () -> controller.getSignRequestDetail("s1"))
                                .getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    @DisplayName("getSignRequestDocument returns bytes")
    void getSignRequestDocument_returnsBytes() {
        User user = user("alice");
        when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user));
        when(workflowSessionService.getSignRequestDocument("s1", user)).thenReturn(new byte[] {9});

        ResponseEntity<byte[]> response =
                as(principal("alice"), () -> controller.getSignRequestDocument("s1"));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    // -------------------------------------------------------------------------
    // signDocument
    // -------------------------------------------------------------------------

    @Nested
    @DisplayName("signDocument")
    class SignDocument {

        @Test
        void success_returns204() {
            User user = user("alice");
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user));
            var request = new stirling.software.proprietary.workflow.dto.SignDocumentRequest();

            ResponseEntity<?> response =
                    as(principal("alice"), () -> controller.signDocument("s1", request));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
            verify(workflowSessionService).signDocument("s1", user, request);
        }

        @Test
        void illegalArgument_returns400() {
            User user = user("alice");
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user));
            var request = new stirling.software.proprietary.workflow.dto.SignDocumentRequest();
            doThrow(new IllegalArgumentException("bad cert"))
                    .when(workflowSessionService)
                    .signDocument(anyString(), any(), any());

            ResponseEntity<?> response =
                    as(principal("alice"), () -> controller.signDocument("s1", request));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        }

        @Test
        void unexpectedError_returns500() {
            User user = user("alice");
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user));
            var request = new stirling.software.proprietary.workflow.dto.SignDocumentRequest();
            doThrow(new RuntimeException("boom"))
                    .when(workflowSessionService)
                    .signDocument(anyString(), any(), any());

            ResponseEntity<?> response =
                    as(principal("alice"), () -> controller.signDocument("s1", request));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    // -------------------------------------------------------------------------
    // declineSignRequest
    // -------------------------------------------------------------------------

    @Test
    @DisplayName("declineSignRequest returns 204")
    void declineSignRequest_returns204() {
        User user = user("alice");
        when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user));

        ResponseEntity<?> response =
                as(principal("alice"), () -> controller.declineSignRequest("s1"));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        verify(workflowSessionService).declineSignRequest("s1", user);
    }

    @Test
    @DisplayName("declineSignRequest preserves the service rejection status")
    void declineSignRequest_serviceError() {
        User user = user("alice");
        when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user));
        doThrow(new ResponseStatusException(HttpStatus.BAD_REQUEST, "x"))
                .when(workflowSessionService)
                .declineSignRequest("s1", user);

        org.assertj.core.api.Assertions.assertThatThrownBy(
                        () -> as(principal("alice"), () -> controller.declineSignRequest("s1")))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
    }

    // -------------------------------------------------------------------------
    // getCurrentUser (via any authenticated endpoint) — unknown user maps to 401/handler error
    // -------------------------------------------------------------------------

    @Test
    @DisplayName("unknown principal surfaces as handler error response")
    void unknownUser_listSignRequests_returns500() {
        when(userService.findByUsernameIgnoreCase("ghost")).thenReturn(Optional.empty());

        // getCurrentUser throws 401 inside the try, caught and remapped to 500 by listSignRequests
        ResponseEntity<?> response = as(principal("ghost"), () -> controller.listSignRequests());

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
    }

    // -------------------------------------------------------------------------
    // validateCertificate
    // -------------------------------------------------------------------------

    @Nested
    @DisplayName("validateCertificate")
    class ValidateCertificate {

        @Test
        void missingFileForP12_throwsBadRequest() {
            User user = user("alice");
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user));

            org.assertj.core.api.Assertions.assertThatThrownBy(
                            () ->
                                    as(
                                            principal("alice"),
                                            () ->
                                                    controller.validateCertificate(
                                                            "P12", "pw", null, null, null, null)))
                    .isInstanceOf(ResponseStatusException.class)
                    .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                    .isEqualTo(HttpStatus.BAD_REQUEST);
        }

        @Test
        void serverType_returnsValidTrueWithNullInfo() {
            User user = user("alice");
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user));
            when(certificateSubmissionValidator.validateAndExtractInfo(any(), eq("SERVER"), any()))
                    .thenReturn(null);

            ResponseEntity<?> response =
                    as(
                            principal("alice"),
                            () ->
                                    controller.validateCertificate(
                                            "SERVER", null, null, null, null, null));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        }

        @Test
        void validP12_returnsCertInfo() {
            User user = user("alice");
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user));
            InMemoryMultipartFile p12 =
                    new InMemoryMultipartFile(
                            "p12File", "c.p12", "application/octet-stream", new byte[] {1});
            CertificateInfo info =
                    new CertificateInfo(
                            "Signer", "CA", new java.util.Date(), new java.util.Date(), true);
            when(certificateSubmissionValidator.validateAndExtractInfo(any(), eq("P12"), eq("pw")))
                    .thenReturn(info);

            ResponseEntity<stirling.software.proprietary.workflow.dto.CertificateValidationResponse>
                    response =
                            as(
                                    principal("alice"),
                                    () ->
                                            controller.validateCertificate(
                                                    "P12", "pw", p12, null, null, null));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(response.getBody().valid()).isTrue();
            assertThat(response.getBody().subjectName()).isEqualTo("Signer");
        }

        @Test
        void validatorThrows_returnsValidFalse() {
            User user = user("alice");
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user));
            InMemoryMultipartFile p12 =
                    new InMemoryMultipartFile(
                            "p12File", "c.p12", "application/octet-stream", new byte[] {1});
            when(certificateSubmissionValidator.validateAndExtractInfo(any(), any(), any()))
                    .thenThrow(new ResponseStatusException(HttpStatus.BAD_REQUEST, "bad password"));

            ResponseEntity<stirling.software.proprietary.workflow.dto.CertificateValidationResponse>
                    response =
                            as(
                                    principal("alice"),
                                    () ->
                                            controller.validateCertificate(
                                                    "P12", "wrong", p12, null, null, null));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(response.getBody().valid()).isFalse();
            assertThat(response.getBody().error()).isEqualTo("bad password");
        }
    }
}
