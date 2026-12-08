package stirling.software.SPDF.model.api.filter;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.SPDF.model.api.PDFComparison;

@Data
@EqualsAndHashCode(callSuper = true)
public class PageRotationRequest extends PDFComparison {

    @RestForm
    @Schema(description = "Rotation in degrees", required = true, defaultValue = "0")
    private int rotation;
}
