package stirling.software.SPDF.model.api;

import java.util.List;

import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

@Data
@EqualsAndHashCode
public class HandleDataRequest {

    @RestForm
    @Schema(description = "The input files", required = true)
    private List<FileUpload> fileInput;

    @RestForm
    @Schema(
            description =
                    "Pipeline configuration in JSON format containing name and operations list",
            type = SchemaType.STRING,
            example =
                    "{\\\"name\\\":\\\"Prepare-pdfs-for-email\\\",\\\"pipeline\\\":[{\\\"operation\\\":\\\"/api/v1/misc/repair\\\",\\\"parameters\\\":{}},{\\\"operation\\\":\\\"/api/v1/security/sanitize-pdf\\\",\\\"parameters\\\":{\\\"removeJavaScript\\\":true,\\\"removeEmbeddedFiles\\\":false}},{\\\"operation\\\":\\\"/api/v1/misc/compress-pdf\\\",\\\"parameters\\\":{\\\"optimizeLevel\\\":2}}]}",
            required = true)
    private String json;

    // Absent parts bind as an empty list; Spring gave null, which handleData answers with 200
    public MultipartFile[] getFileInput() {
        return fileInput == null || fileInput.isEmpty()
                ? null
                : MultipartFiles.of(fileInput).toArray(new MultipartFile[0]);
    }

    public void setFileInput(MultipartFile[] fileInput) {
        this.fileInput =
                fileInput == null ? null : new java.util.ArrayList<>(java.util.List.of(fileInput));
    }
}
