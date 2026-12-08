package stirling.software.SPDF.model.api.misc;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class FlattenRequest extends PDFFile {

    @Schema(
            description = "True flattens only form fields; false turns every page into an image",
            required = true,
            defaultValue = "false")
    @RestForm
    private Boolean flattenOnlyForms = false;

    @RestForm
    @Schema(
            description = "DPI for the page images when flattening full pages (default 300)",
            minimum = "72")
    private Integer renderDpi;
}
