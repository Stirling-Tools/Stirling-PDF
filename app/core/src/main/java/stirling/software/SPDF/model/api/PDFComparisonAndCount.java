package stirling.software.SPDF.model.api;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class PDFComparisonAndCount extends PDFComparison {
    @RestForm
    @Schema(description = "Count", required = true, defaultValue = "0")
    private int pageCount;
}
