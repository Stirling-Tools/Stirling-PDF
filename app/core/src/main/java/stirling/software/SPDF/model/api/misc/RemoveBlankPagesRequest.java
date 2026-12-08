package stirling.software.SPDF.model.api.misc;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class RemoveBlankPagesRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "The threshold value to determine blank pages",
            required = true,
            minimum = "0",
            maximum = "255",
            defaultValue = "10")
    private int threshold = 10;

    @RestForm
    @Schema(
            description = "The percentage of white color on a page to consider it as blank",
            required = true,
            minimum = "0.1",
            maximum = "100",
            defaultValue = "99.9")
    private float whitePercent = 99.9f;
}
