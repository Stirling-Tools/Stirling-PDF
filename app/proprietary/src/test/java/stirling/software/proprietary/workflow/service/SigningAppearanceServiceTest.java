package stirling.software.proprietary.workflow.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.PdfSigningService;
import stirling.software.proprietary.workflow.dto.StampAppearanceRequest;
import stirling.software.proprietary.workflow.model.ParticipantStatus;
import stirling.software.proprietary.workflow.model.WorkflowParticipant;
import stirling.software.proprietary.workflow.model.WorkflowSession;

class SigningAppearanceServiceTest {

    private static final byte[] PDF = {1, 2, 3};

    private PdfSigningService pdfSigningService;
    private SigningAppearanceService service;
    private WorkflowParticipant me;
    private WorkflowParticipant other;
    private WorkflowSession session;

    @BeforeEach
    void setUp() {
        pdfSigningService = mock(PdfSigningService.class);
        ApplicationProperties props = new ApplicationProperties();
        props.getAutomaticallyGenerated().setKey("appearance-test-key");
        service =
                new SigningAppearanceService(
                        pdfSigningService,
                        new MetadataEncryptionService(props),
                        new tools.jackson.databind.ObjectMapper());
        me = participant(1L, ParticipantStatus.VIEWED);
        other = participant(2L, ParticipantStatus.SIGNED);
        session = new WorkflowSession();
        session.setParticipants(new ArrayList<>(List.of(me, other)));
        session.setWorkflowMetadata(
                new HashMap<>(
                        Map.of(
                                "showSignature", true,
                                "pageNumber", 2,
                                "showLogo", true,
                                "showCertificateDetails", true)));
    }

    @Test
    void nothingIsKeptWhenTheOwnerHidesStamps() throws Exception {
        session.getWorkflowMetadata().put("includeSummaryPage", true);

        assertThat(service.capture(session, me, request("Buyer"), PDF)).isNull();
        verify(pdfSigningService, never()).checkAppearance(any(), any());
    }

    @Test
    void aFieldAnotherSignerTookIsRefused() {
        other.getParticipantMetadata()
                .put(SigningAppearanceService.METADATA_KEY, Map.of("fieldName", "Buyer"));

        assertThat(SigningAppearanceService.claimedFields(session, me)).containsExactly("Buyer");
        assertThatThrownBy(() -> service.capture(session, me, request("Buyer"), PDF))
                .isInstanceOfSatisfying(
                        ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
    }

    @Test
    void aPlacementTheDocumentCannotTakeIsABadRequest() throws Exception {
        doThrow(new IllegalArgumentException("no such field"))
                .when(pdfSigningService)
                .checkAppearance(any(), any());

        assertThatThrownBy(() -> service.capture(session, me, request("Missing"), PDF))
                .isInstanceOfSatisfying(
                        ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
    }

    @Test
    void theStoredStampSignsWithTheOwnersSettings() throws Exception {
        StampAppearanceRequest request = request(null);
        request.setPageNumber(3);
        request.setStampGraphic("NONE");
        me.setName("Fallback");
        me.getParticipantMetadata()
                .put(
                        SigningAppearanceService.METADATA_KEY,
                        service.capture(session, me, request, PDF));

        PdfSigningService.Appearance appearance =
                service.appearanceFor(
                        SigningAppearanceService.SessionStamp.of(session),
                        me,
                        "Approval",
                        "London",
                        4);

        assertThat(appearance.showSignature()).isTrue();
        assertThat(appearance.pageIndex()).isEqualTo(2);
        assertThat(appearance.stampGraphic()).isEqualTo("NONE");
        assertThat(appearance.showWatermark()).isTrue();
        assertThat(appearance.showCertificateDetails()).isTrue();
        assertThat(appearance.name()).isEqualTo("Fallback");
        assertThat(appearance.defaultSlot()).isEqualTo(4);
        assertThat(SigningAppearanceService.usesDefaultBox(service.stampOf(me))).isTrue();
    }

    @Test
    void submissionsFromBeforeStampsUseTheSessionPage() {
        me.setName("Participant");
        PdfSigningService.Appearance appearance =
                service.appearanceFor(
                        SigningAppearanceService.SessionStamp.of(session), me, "Approval", "", 0);

        assertThat(appearance.pageIndex()).isEqualTo(1);
        assertThat(appearance.fieldName()).isNull();
        assertThat(appearance.name()).isEqualTo("Participant");
    }

    @Test
    void finalisingDropsTheSignersImage() {
        Map<String, Object> metadata = new HashMap<>();
        metadata.put(
                SigningAppearanceService.METADATA_KEY,
                Map.of("fieldName", "Buyer", "signatureImage", "secret"));

        SigningAppearanceService.clear(metadata);

        Map<?, ?> kept = (Map<?, ?>) metadata.get(SigningAppearanceService.METADATA_KEY);
        assertThat(kept.containsKey("signatureImage")).isFalse();
        assertThat(kept.get("fieldName")).isEqualTo("Buyer");
    }

    private static StampAppearanceRequest request(String fieldName) {
        StampAppearanceRequest request = new StampAppearanceRequest();
        request.setFieldName(fieldName);
        request.setStampGraphic("NAME");
        request.setTimeZone("Europe/London");
        return request;
    }

    private static WorkflowParticipant participant(Long id, ParticipantStatus status) {
        WorkflowParticipant participant = new WorkflowParticipant();
        participant.setId(id);
        participant.setStatus(status);
        participant.setParticipantMetadata(new HashMap<>());
        return participant;
    }
}
