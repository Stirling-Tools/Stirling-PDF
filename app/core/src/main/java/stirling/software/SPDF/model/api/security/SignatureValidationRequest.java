package stirling.software.SPDF.model.api.security;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

@Data
@EqualsAndHashCode(callSuper = true)
public class SignatureValidationRequest extends PDFFile {

    @RestForm
    @Schema(
            description =
                    "Optional X.509 certificate (PEM or DER). If given, only signatures"
                            + " chaining to it are trusted.")
    private FileUpload certFile;

    public MultipartFile getCertFile() {
        return MultipartFiles.of(certFile);
    }
}
