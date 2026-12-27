package stirling.software.proprietary.workflow.service;

import java.io.IOException;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

import org.apache.commons.lang3.StringUtils;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import com.fasterxml.jackson.annotation.JsonInclude;

import lombok.RequiredArgsConstructor;

import stirling.software.common.service.PdfSigningService;
import stirling.software.common.service.SignatureLogoStore;
import stirling.software.proprietary.workflow.dto.StampAppearanceRequest;
import stirling.software.proprietary.workflow.model.ParticipantStatus;
import stirling.software.proprietary.workflow.model.WorkflowParticipant;
import stirling.software.proprietary.workflow.model.WorkflowSession;

import tools.jackson.databind.ObjectMapper;

/**
 * A participant's stamp: checked against the document when they submit, kept in their metadata, and
 * turned into the signing appearance at finalization.
 */
@Service
@RequiredArgsConstructor
public class SigningAppearanceService {

    static final String METADATA_KEY = "stampAppearance";

    private final PdfSigningService pdfSigningService;
    private final MetadataEncryptionService metadataEncryptionService;
    private final ObjectMapper objectMapper;

    /** The owner's session-wide choices; legacy sessions only have the first three. */
    public record SessionStamp(
            boolean showSignature,
            Integer pageNumber,
            boolean showWatermark,
            boolean showCertificateDetails,
            boolean includeSummaryPage) {

        /** The summary page replaces the per-signer stamps. */
        public boolean stampsShown() {
            return showSignature && !includeSummaryPage;
        }

        public static SessionStamp of(WorkflowSession session) {
            Map<String, Object> m =
                    session.getWorkflowMetadata() == null
                            ? Map.of()
                            : session.getWorkflowMetadata();
            return new SessionStamp(
                    Boolean.TRUE.equals(m.get("showSignature")),
                    m.get("pageNumber") instanceof Number page ? page.intValue() : null,
                    Boolean.TRUE.equals(m.get("showLogo")),
                    Boolean.TRUE.equals(m.get("showCertificateDetails")),
                    Boolean.TRUE.equals(m.get("includeSummaryPage")));
        }
    }

    /** A participant's stamp as kept in their metadata; the image is encrypted. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record StoredStamp(
            String stampGraphic,
            String name,
            String fieldName,
            Integer pageNumber,
            Float x,
            Float y,
            Float width,
            Float height,
            String timeZone,
            String signedByLabel,
            String dateLabel,
            String reasonLabel,
            String locationLabel,
            String signatureImage) {

        public boolean usesDefaultBox() {
            return fieldName == null && x == null;
        }
    }

    /**
     * Validates the request against {@code pdf} and returns what to store, or null when the session
     * draws no stamps. A field another signer already chose is refused.
     */
    public Map<String, Object> capture(
            WorkflowSession session,
            WorkflowParticipant participant,
            StampAppearanceRequest r,
            byte[] pdf)
            throws IOException {
        SessionStamp sessionStamp = SessionStamp.of(session);
        if (!sessionStamp.stampsShown()) {
            return null;
        }
        String fieldName = StringUtils.trimToNull(r.getFieldName());
        if (fieldName != null && claimedFields(session, participant).contains(fieldName)) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    "Another participant is already signing in the field " + fieldName);
        }
        byte[] image = imageOf(r);
        StoredStamp stamp =
                new StoredStamp(
                        r.getStampGraphic(),
                        StringUtils.trimToNull(r.getName()),
                        fieldName,
                        r.getPageNumber(),
                        r.getX(),
                        r.getY(),
                        r.getWidth(),
                        r.getHeight(),
                        r.getTimeZone(),
                        r.getSignedByLabel(),
                        r.getDateLabel(),
                        r.getReasonLabel(),
                        r.getLocationLabel(),
                        image == null ? null : metadataEncryptionService.encryptBytes(image));
        try {
            pdfSigningService.checkAppearance(pdf, appearance(sessionStamp, stamp, image, null));
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage(), e);
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException("Could not check the signature placement", e);
        }
        return objectMapper.convertValue(stamp, Map.class);
    }

    /** The participant's stored stamp, or null for submissions made before stamps. */
    public StoredStamp stampOf(WorkflowParticipant participant) {
        Map<String, Object> metadata = participant.getParticipantMetadata();
        Object stored = metadata == null ? null : metadata.get(METADATA_KEY);
        return stored == null ? null : objectMapper.convertValue(stored, StoredStamp.class);
    }

    public static boolean usesDefaultBox(StoredStamp stamp) {
        return stamp == null || stamp.usesDefaultBox();
    }

    /** The appearance this participant signs with. */
    public PdfSigningService.Appearance appearanceFor(
            SessionStamp session,
            WorkflowParticipant participant,
            String reason,
            String location,
            int defaultSlot) {
        StoredStamp stamp = stampOf(participant);
        byte[] image =
                stamp == null || stamp.signatureImage() == null
                        ? null
                        : metadataEncryptionService.decryptBytes(stamp.signatureImage());
        return appearance(session, stamp, image, participant.getName()).toBuilder()
                .reason(reason)
                .location(location)
                .defaultSlot(defaultSlot)
                .build();
    }

    /** Drops the signer's image once the document is final. */
    public static void clear(Map<String, Object> participantMetadata) {
        if (participantMetadata != null
                && participantMetadata.get(METADATA_KEY) instanceof Map<?, ?> stored) {
            Map<Object, Object> copy = new HashMap<>(stored);
            copy.remove("signatureImage");
            participantMetadata.put(METADATA_KEY, copy);
        }
    }

    private static PdfSigningService.Appearance appearance(
            SessionStamp session, StoredStamp stamp, byte[] image, String fallbackName) {
        PdfSigningService.Appearance.AppearanceBuilder builder =
                PdfSigningService.Appearance.builder()
                        .showSignature(session.stampsShown())
                        .showWatermark(session.showWatermark())
                        .showCertificateDetails(session.showCertificateDetails())
                        .name(fallbackName);
        Integer page =
                stamp != null && stamp.pageNumber() != null
                        ? stamp.pageNumber()
                        : session.pageNumber();
        builder.pageIndex(page != null ? page - 1 : null);
        if (stamp == null) {
            return builder.build();
        }
        if (stamp.name() != null) {
            builder.name(stamp.name());
        }
        if (session.stampsShown()) {
            builder.fieldName(stamp.fieldName())
                    .x(stamp.x())
                    .y(stamp.y())
                    .width(stamp.width())
                    .height(stamp.height());
        }
        return builder.stampGraphic(stamp.stampGraphic())
                .signatureImage(image)
                .timeZone(stamp.timeZone())
                .signedByLabel(stamp.signedByLabel())
                .dateLabel(stamp.dateLabel())
                .reasonLabel(stamp.reasonLabel())
                .locationLabel(stamp.locationLabel())
                .build();
    }

    private static byte[] imageOf(StampAppearanceRequest request) throws IOException {
        if (!"IMAGE".equals(request.getStampGraphic())
                || request.getSignatureImage() == null
                || request.getSignatureImage().isEmpty()) {
            return null;
        }
        try {
            SignatureLogoStore.requireUploadSize(
                    request.getSignatureImage().getSize(), "signatureImage");
            return SignatureLogoStore.toPng(
                    request.getSignatureImage().getBytes(), "signatureImage");
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage(), e);
        }
    }

    /** Fields that signed participants other than {@code participant} sign into. */
    public static List<String> claimedFields(
            WorkflowSession session, WorkflowParticipant participant) {
        return session.getParticipants().stream()
                .filter(other -> !Objects.equals(other.getId(), participant.getId()))
                .filter(other -> other.getStatus() == ParticipantStatus.SIGNED)
                .map(WorkflowParticipant::getParticipantMetadata)
                .filter(Objects::nonNull)
                .map(metadata -> metadata.get(METADATA_KEY))
                .filter(stored -> stored instanceof Map<?, ?>)
                .map(stored -> ((Map<?, ?>) stored).get("fieldName"))
                .filter(String.class::isInstance)
                .map(String.class::cast)
                .toList();
    }
}
