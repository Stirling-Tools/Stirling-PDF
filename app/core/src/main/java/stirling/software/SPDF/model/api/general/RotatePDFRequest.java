package stirling.software.SPDF.model.api.general;

import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class RotatePDFRequest extends PDFFile {

    @RestForm
    @Schema(
            description =
                    "The clockwise angle by which to rotate all pages in the PDF file. Must be a multiple of 90.",
            type = SchemaType.INTEGER,
            required = true,
            enumeration = {"0", "90", "180", "270"})
    private Integer angle = 90;
}
