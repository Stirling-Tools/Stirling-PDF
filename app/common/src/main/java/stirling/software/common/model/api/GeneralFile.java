package stirling.software.common.model.api;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

@Data
@EqualsAndHashCode
public class GeneralFile {

    @RestForm
    @Schema(description = "The input file", required = true, format = "binary")
    private FileUpload fileInput;

    public MultipartFile getFileInput() {
        return MultipartFiles.of(fileInput);
    }
}
