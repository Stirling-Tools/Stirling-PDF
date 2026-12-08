package stirling.software.common.model.api.converters;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class HTMLToPdfRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "Zoom level for displaying the website. Default is '1'.",
            required = true,
            defaultValue = "1")
    private float zoom = 1;
}
