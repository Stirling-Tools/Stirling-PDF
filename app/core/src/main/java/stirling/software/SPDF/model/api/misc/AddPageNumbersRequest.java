package stirling.software.SPDF.model.api.misc;

import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.SPDF.model.api.PDFWithPageNums;

@Data
@EqualsAndHashCode(callSuper = true)
public class AddPageNumbersRequest extends PDFWithPageNums {

    @RestForm
    @Schema(
            description = "Font type for page numbers",
            enumeration = {"helvetica", "courier", "times"},
            required = true)
    private String fontType;

    @RestForm
    @Schema(
            description =
                    "Where to place the number on a 3x3 grid: 1=top-left, 2=top-center,"
                            + " 3=top-right, 4=middle-left, 5=center, 6=middle-right,"
                            + " 7=bottom-left, 8=bottom-center, 9=bottom-right",
            type = SchemaType.INTEGER,
            enumeration = {"1", "2", "3", "4", "5", "6", "7", "8", "9"},
            defaultValue = "8",
            required = true)
    private int position = 8;

    @RestForm
    @Schema(
            description =
                    "Text for each number, e.g. 'Page {n} of {total}'. Placeholders: {n}"
                            + " (counts numbered pages only, from startingNumber), {total} (all pages"
                            + " in the file), {filename}.",
            example = "Page {n} of {total}",
            defaultValue = "{n}")
    private String customText = "{n}";

    @RestForm
    @Schema(description = "Which pages to number (e.g. '1,3-5,7' or 'all')", defaultValue = "all")
    private String pagesToNumber = "all";

    @RestForm
    @Schema(description = "Starting number for page numbering", minimum = "1", defaultValue = "1")
    private int startingNumber = 1;

    @RestForm
    @Schema(description = "Font size for page numbers", minimum = "1", defaultValue = "12")
    private float fontSize = 12;

    @RestForm
    @Schema(
            description = "Hex colour for page numbers (e.g. #FF0000)",
            example = "#000000",
            defaultValue = "#000000")
    private String fontColor = "#000000";

    @RestForm
    @Schema(
            description = "Custom margin: small/medium/large/x-large",
            enumeration = {"small", "medium", "large", "x-large"},
            defaultValue = "medium")
    private String customMargin = "medium";

    @RestForm
    @Schema(
            description =
                    "Zero-padding width for page numbers (Bates Stamping). Set to 0 to disable padding",
            minimum = "0",
            defaultValue = "0")
    private int zeroPad = 0;
}
