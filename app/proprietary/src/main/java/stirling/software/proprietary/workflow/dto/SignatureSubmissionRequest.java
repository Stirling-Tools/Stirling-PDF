package stirling.software.proprietary.workflow.dto;

import org.springframework.web.multipart.MultipartFile;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.EqualsAndHashCode;
import lombok.NoArgsConstructor;

/**
 * Request DTO for submitting a signature (wet signature or certificate). Used when a participant
 * completes their signing action. Supports multiple wet signatures.
 */
@Data
@EqualsAndHashCode(callSuper = true)
@NoArgsConstructor
@AllArgsConstructor
public class SignatureSubmissionRequest extends StampAppearanceRequest {

    // Certificate submission fields
    private String certType; // P12, JKS, SERVER, USER_CERT
    private String password;
    private MultipartFile p12File;
    private MultipartFile jksFile;
    private MultipartFile privateKeyFile;
    private MultipartFile certFile;
    private String location;
    private String reason;

    // Wet signatures (JSON array string with coordinates and image data)
    private String wetSignaturesData;

    // Participant identification
    private String participantToken;
}
