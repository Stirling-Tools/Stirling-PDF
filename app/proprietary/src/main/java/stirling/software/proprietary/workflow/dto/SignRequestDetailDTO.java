package stirling.software.proprietary.workflow.dto;

import java.util.List;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import stirling.software.proprietary.workflow.model.ParticipantStatus;

/** DTO for sign request detail (participant view) */
@Data
@NoArgsConstructor
@AllArgsConstructor
public class SignRequestDetailDTO {
    private String sessionId;
    private String documentName;
    private String ownerUsername;
    private String message;
    private String dueDate;
    private String createdAt;
    private ParticipantStatus myStatus;
    private boolean finalized;
    private boolean canSign;
    private List<SigningParticipantPreview> participants = List.of();
    // Signature appearance settings (read-only, configured by owner)
    private Boolean showSignature;
    private Integer pageNumber;
    private String reason;
    private String location;
    private Boolean showLogo;
    private boolean showCertificateDetails;
    private boolean includeSummaryPage;

    /** Signature fields other participants have already chosen. */
    private List<String> claimedFields = List.of();
}
