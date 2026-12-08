package stirling.software.SPDF.model.api;

import org.eclipse.microprofile.openapi.annotations.media.Schema;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.web.MultipartFile;

@Data
@EqualsAndHashCode
public class ImageFile {
    @Schema(description = "The input image file", required = true, format = "binary")
    private MultipartFile fileInput;
}
