package stirling.software.SPDF.model.api;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class PDFComparison extends PDFFile {

    @RestForm
    @Schema(
            description = "The comparison type, accepts Greater, Equal, Less than",
            enumeration = {"Greater", "Equal", "Less"},
            required = true)
    private String comparator;
}
