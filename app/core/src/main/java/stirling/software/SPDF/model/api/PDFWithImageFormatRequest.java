package stirling.software.SPDF.model.api;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class PDFWithImageFormatRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "The output image format e.g., 'png', 'jpeg', or 'gif'",
            enumeration = {"png", "jpeg", "gif"},
            required = true,
            defaultValue = "png")
    private String format = "png";
}
