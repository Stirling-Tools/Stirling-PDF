package stirling.software.SPDF.model.api.converters;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

@Data
@EqualsAndHashCode
public class ConvertCbzToPdfRequest {

    @RestForm
    @Schema(description = "The input CBZ file to be converted to a PDF file", required = true)
    private FileUpload fileInput;

    @RestForm
    @Schema(
            description = "Optimize the output PDF for ebook reading using Ghostscript",
            defaultValue = "false")
    private boolean optimizeForEbook;

    public MultipartFile getFileInput() {
        return MultipartFiles.of(fileInput);
    }
}
