package stirling.software.SPDF.model.api.security;

import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class RedactPdfRequest extends PDFFile {

    @Schema(
            description =
                    "Text to redact, one term per line (not comma-separated); each line is"
                            + " a regex when useRegex=true",
            example = "text\ntext2",
            required = true)
    @RestForm
    private String listOfText;

    @RestForm
    @Schema(
            description = "Whether to use regex for the listOfText",
            defaultValue = "false",
            required = true)
    private Boolean useRegex = false;

    @RestForm
    @Schema(
            description = "Whether to use whole word search",
            defaultValue = "false",
            required = true)
    private Boolean wholeWordSearch = false;

    @RestForm
    @Schema(
            description = "Whether matching is case-sensitive, for plain text and regex alike",
            defaultValue = "false")
    private Boolean caseSensitive = false;

    @RestForm
    @Schema(description = "The color for redaction", defaultValue = "#000000", required = true)
    private String redactColor = "#000000";

    @RestForm
    @Schema(
            description = "Extra space around each redaction box, in points",
            type = SchemaType.NUMBER,
            defaultValue = "0",
            required = true)
    private float customPadding = 0f;

    @RestForm
    @Schema(
            description = "Rasterize every output page, making page text unselectable",
            defaultValue = "false",
            required = true)
    private Boolean convertPDFToImage = Boolean.FALSE;
}
