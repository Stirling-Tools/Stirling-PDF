package stirling.software.SPDF.model.api;

import java.util.List;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

@Data
@EqualsAndHashCode
public class MultiplePDFFiles {
    @RestForm
    @Schema(description = "The input PDF files", required = true)
    private List<FileUpload> fileInput;

    public MultipartFile[] getFileInput() {
        return fileInput == null
                ? null
                : MultipartFiles.of(fileInput).toArray(new MultipartFile[0]);
    }

    public void setFileInput(MultipartFile[] fileInput) {
        this.fileInput =
                fileInput == null ? null : new java.util.ArrayList<>(java.util.List.of(fileInput));
    }
}
