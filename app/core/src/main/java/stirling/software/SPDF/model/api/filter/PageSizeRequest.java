package stirling.software.SPDF.model.api.filter;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.SPDF.model.api.PDFComparison;

@Data
@EqualsAndHashCode(callSuper = true)
public class PageSizeRequest extends PDFComparison {

    @RestForm
    @Schema(
            description = "Standard Page Size",
            enumeration = {"A0", "A1", "A2", "A3", "A4", "A5", "A6", "LETTER", "LEGAL"},
            defaultValue = "A4",
            required = true)
    private String standardPageSize = "A4";
}
