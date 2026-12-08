package stirling.software.proprietary.workflow.dto;

import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

/**
 * Request DTO for submitting a signature (wet signature or certificate). Used when a participant
 * completes their signing action. Supports multiple wet signatures.
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
public class SignatureSubmissionRequest {

    // Certificate submission fields
    @RestForm private String certType; // P12, JKS, SERVER, USER_CERT
    @RestForm private String password;
    @RestForm private FileUpload p12File;
    @RestForm private FileUpload jksFile;
    @RestForm private FileUpload privateKeyFile;
    @RestForm private FileUpload certFile;
    @RestForm private Boolean showSignature;
    @RestForm private Integer pageNumber;
    @RestForm private String location;
    @RestForm private String reason;
    @RestForm private Boolean showLogo;

    // Wet signatures (JSON array string with coordinates and image data)
    @RestForm private String wetSignaturesData;

    // Participant identification
    @RestForm private String participantToken;

    public MultipartFile getP12File() {
        return MultipartFiles.of(p12File);
    }

    public MultipartFile getJksFile() {
        return MultipartFiles.of(jksFile);
    }

    public MultipartFile getPrivateKeyFile() {
        return MultipartFiles.of(privateKeyFile);
    }

    public MultipartFile getCertFile() {
        return MultipartFiles.of(certFile);
    }
}
