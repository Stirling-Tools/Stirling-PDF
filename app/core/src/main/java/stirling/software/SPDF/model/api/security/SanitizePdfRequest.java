package stirling.software.SPDF.model.api.security;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class SanitizePdfRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "Remove JavaScript actions from the PDF",
            defaultValue = "true",
            required = true)
    private Boolean removeJavaScript = true;

    @RestForm
    @Schema(
            description = "Remove embedded files from the PDF",
            defaultValue = "true",
            required = true)
    private Boolean removeEmbeddedFiles = true;

    @RestForm
    @Schema(
            description = "Remove XMP metadata from the PDF",
            defaultValue = "false",
            required = true)
    private Boolean removeXMPMetadata = false;

    @RestForm
    @Schema(
            description = "Remove document info metadata from the PDF",
            defaultValue = "false",
            required = true)
    private Boolean removeMetadata = false;

    @RestForm
    @Schema(description = "Remove links from the PDF", defaultValue = "false", required = true)
    private Boolean removeLinks = false;

    @RestForm
    @Schema(description = "Remove fonts from the PDF", defaultValue = "false", required = true)
    private Boolean removeFonts = false;
}
