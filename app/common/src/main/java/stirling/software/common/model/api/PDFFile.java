package stirling.software.common.model.api;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import jakarta.validation.constraints.AssertTrue;

import lombok.Data;
import lombok.EqualsAndHashCode;
import lombok.NoArgsConstructor;

import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

@Data
@NoArgsConstructor
@EqualsAndHashCode
public class PDFFile {

    @RestForm
    @Schema(description = "The input PDF file", format = "binary")
    private FileUpload fileInput;

    @RestForm
    @Schema(
            description =
                    "File ID for server-side files (can be used instead of fileInput if job was previously done on file in async mode)")
    private String fileId;

    @AssertTrue(message = "Either fileInput or fileId must be provided")
    @Schema(hidden = true)
    private boolean isValid() {
        return (fileInput != null && (fileId == null || fileId.trim().isEmpty()))
                || (fileId != null && !fileId.trim().isEmpty() && fileInput == null);
    }

    public MultipartFile getFileInput() {
        return MultipartFiles.of(fileInput);
    }
}
