package stirling.software.SPDF.model.api.filter;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.SPDF.model.api.PDFComparison;

@Data
@EqualsAndHashCode(callSuper = true)
public class FileSizeRequest extends PDFComparison {

    @RestForm
    @Schema(description = "Size of the file in bytes", required = true, defaultValue = "0")
    private long fileSize;
}
