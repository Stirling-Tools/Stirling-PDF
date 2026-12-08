package stirling.software.SPDF.model.api.converters;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode
public class UrlToPdfRequest {

    @RestForm
    @Schema(description = "The input URL to be converted to a PDF file", required = true)
    private String urlInput;
}
