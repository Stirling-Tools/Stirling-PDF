package stirling.software.SPDF.model.api;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class PDFWithPageSize extends PDFFile {

    @RestForm
    @Schema(
            description =
                    "The scale of pages in the output PDF. Acceptable values are A0-A6, LETTER,"
                            + " LEGAL, KEEP, CUSTOM. KEEP keeps each page's own size.",
            defaultValue = "KEEP",
            enumeration = {
                "A0", "A1", "A2", "A3", "A4", "A5", "A6", "LETTER", "LEGAL", "KEEP", "CUSTOM"
            })
    private String pageSize = "KEEP";

    @RestForm
    @Schema(
            description =
                    "Orientation to apply to the target page size. Ignored when pageSize is KEEP or"
                            + " CUSTOM.",
            defaultValue = "PORTRAIT",
            enumeration = {"PORTRAIT", "LANDSCAPE"})
    private String orientation = "PORTRAIT";
}
