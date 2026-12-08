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
public class ConvertPdfToCbzRequest {

    @RestForm
    @Schema(description = "The input PDF file to be converted to a CBZ file", required = true)
    private FileUpload fileInput;

    @RestForm
    @Schema(
            description = "The DPI (Dots Per Inch) for rendering PDF pages as images",
            example = "150",
            required = true)
    private int dpi = 150;

    public MultipartFile getFileInput() {
        return MultipartFiles.of(fileInput);
    }
}
