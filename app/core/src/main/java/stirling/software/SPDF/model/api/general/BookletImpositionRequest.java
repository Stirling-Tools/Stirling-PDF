package stirling.software.SPDF.model.api.general;

import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class BookletImpositionRequest extends PDFFile {

    @RestForm
    @Schema(
            description =
                    "The number of pages per side for booklet printing (always 2 for proper booklet).",
            type = SchemaType.NUMBER,
            defaultValue = "2",
            required = true,
            enumeration = {"2"})
    private int pagesPerSheet = 2;

    @RestForm
    @Schema(description = "Boolean for if you wish to add border around the pages")
    private Boolean addBorder = false;

    @RestForm
    @Schema(
            description = "The spine location for the booklet.",
            type = SchemaType.STRING,
            defaultValue = "LEFT",
            enumeration = {"LEFT", "RIGHT"})
    private String spineLocation = "LEFT";

    @RestForm
    @Schema(description = "Add gutter margin (inner margin for binding)")
    private Boolean addGutter = false;

    @RestForm
    @Schema(
            description = "Gutter margin size in points (used when addGutter is true)",
            type = SchemaType.NUMBER,
            defaultValue = "12")
    private float gutterSize = 12f;

    @RestForm
    @Schema(description = "Generate both front and back sides (double-sided printing)")
    private Boolean doubleSided = true;

    @RestForm
    @Schema(
            description = "For manual duplex: which pass to generate",
            type = SchemaType.STRING,
            defaultValue = "BOTH",
            enumeration = {"BOTH", "FIRST", "SECOND"})
    private String duplexPass = "BOTH";

    @RestForm
    @Schema(description = "Flip back sides for short-edge duplex printing (default is long-edge)")
    private Boolean flipOnShortEdge = false;
}
