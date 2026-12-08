package stirling.software.SPDF.model.api.general;

import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class MergeMultiplePagesRequest extends PDFFile {

    @Schema(
            description =
                    "Input mode: DEFAULT uses pagesPerSheet; CUSTOM uses explicit cols x rows.",
            required = true,
            type = SchemaType.STRING,
            defaultValue = "DEFAULT",
            enumeration = {"DEFAULT", "CUSTOM"})
    @RestForm
    private String mode = "DEFAULT";

    @RestForm
    @Schema(
            description = "The number of pages to fit onto a single sheet in the output PDF.",
            type = SchemaType.INTEGER,
            enumeration = {"2", "4", "9", "16"})
    private int pagesPerSheet = 2;

    @RestForm
    @Schema(
            description =
                    "The arrangement of pages on the sheet: BY_ROWS fills pages row by row, while BY_COLUMNS fills pages column by column.",
            type = SchemaType.STRING,
            defaultValue = "BY_ROWS",
            enumeration = {"BY_ROWS", "BY_COLUMNS"})
    private String arrangement = "BY_ROWS";

    @RestForm
    @Schema(
            description =
                    "The direction in which pages are arranged on the sheet: LTR (left-to-right) or RTL (right-to-left).",
            type = SchemaType.STRING,
            defaultValue = "LTR",
            enumeration = {"LTR", "RTL"})
    private String readingDirection = "LTR";

    @RestForm
    @Schema(
            description = "Number of rows",
            type = SchemaType.NUMBER,
            defaultValue = "1",
            maximum = "300",
            minimum = "1",
            example = "3")
    private int rows = 1;

    @RestForm
    @Schema(
            description = "Number of columns",
            type = SchemaType.NUMBER,
            defaultValue = "2",
            maximum = "300",
            minimum = "1",
            example = "2")
    private int cols = 2;

    @RestForm
    @Schema(
            description = "The orientation of the output PDF pages",
            type = SchemaType.STRING,
            defaultValue = "PORTRAIT",
            enumeration = {"PORTRAIT", "LANDSCAPE"})
    private String orientation = "PORTRAIT";

    @RestForm
    @Schema(
            description = "Inner margin (in points) to apply around each page when merging",
            type = SchemaType.NUMBER,
            defaultValue = "0",
            minimum = "0",
            example = "200")
    private int innerMargin;

    @RestForm
    @Schema(
            description = "Top margin (in points) to apply to the output pages when merging",
            type = SchemaType.NUMBER,
            defaultValue = "0",
            minimum = "0",
            example = "200")
    private int topMargin;

    @RestForm
    @Schema(
            description = "Bottom margin (in points) to apply to the output pages when merging",
            type = SchemaType.NUMBER,
            defaultValue = "0",
            minimum = "0",
            example = "200")
    private int bottomMargin;

    @RestForm
    @Schema(
            description = "Left margin (in points) to apply to the output pages when merging",
            type = SchemaType.NUMBER,
            defaultValue = "0",
            minimum = "0",
            example = "200")
    private int leftMargin;

    @RestForm
    @Schema(
            description = "Right margin (in points) to apply to the output pages when merging",
            type = SchemaType.NUMBER,
            defaultValue = "0",
            minimum = "0",
            example = "200")
    private int rightMargin;

    @RestForm
    @Schema(
            description = "Border width (in points) to apply around each page when merging",
            type = SchemaType.NUMBER,
            defaultValue = "1",
            minimum = "0",
            example = "2")
    private int borderWidth = 1;

    @RestForm
    @Schema(description = "Boolean for if you wish to add border around the pages")
    private Boolean addBorder;
}
