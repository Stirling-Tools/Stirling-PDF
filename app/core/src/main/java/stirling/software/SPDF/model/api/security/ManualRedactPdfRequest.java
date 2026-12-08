package stirling.software.SPDF.model.api.security;

import java.util.List;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.SPDF.model.api.PDFWithPageNums;
import stirling.software.common.model.api.security.RedactionArea;

@Data
@EqualsAndHashCode(callSuper = true)
public class ManualRedactPdfRequest extends PDFWithPageNums {
    // Shadows the shared "all" default: here these pages are blacked out entirely.
    @RestForm
    @Schema(
            description =
                    "Pages to wipe completely, e.g. '1,3-5'. Omit to redact only the listed"
                            + " areas.")
    private String pageNumbers;

    @Schema(
            description =
                    "Areas whose covered page content is removed: page (from 1), x and y"
                            + " of the top-left corner from the page's top-left, width and height,"
                            + " in points",
            required = true)
    private List<RedactionArea> redactions;

    @RestForm
    @Schema(
            description =
                    "Rasterize every output page, making page text unselectable."
                            + " Redaction areas already remove covered page content by default.",
            defaultValue = "false",
            required = true)
    private Boolean convertPDFToImage = false;

    @RestForm
    @Schema(
            description = "The color used to fully redact certain pages",
            defaultValue = "#000000",
            required = true)
    private String pageRedactionColor = "#000000";
}
