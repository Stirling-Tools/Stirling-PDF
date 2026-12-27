package stirling.software.SPDF.model.api.security;

import org.springframework.web.multipart.MultipartFile;

import io.swagger.v3.oas.annotations.media.Schema;

import lombok.Data;

@Data
public class CertificateInfoRequest {

    @Schema(
            description = "Format of the uploaded certificate",
            allowableValues = {"PEM", "PKCS12", "PFX", "JKS"},
            requiredMode = Schema.RequiredMode.REQUIRED)
    private String certType;

    @Schema(description = "PEM certificate for certType PEM; no private key is needed.")
    private MultipartFile certFile;

    @Schema(description = "PKCS#12 keystore for certType PKCS12 or PFX (.p12 or .pfx).")
    private MultipartFile p12File;

    @Schema(description = "Java KeyStore for certType JKS (.jks).")
    private MultipartFile jksFile;

    @Schema(description = "Keystore password for PKCS12, PFX and JKS.", format = "password")
    private String password;
}
