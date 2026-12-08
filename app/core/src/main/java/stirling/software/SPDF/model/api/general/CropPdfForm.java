package stirling.software.SPDF.model.api.general;

import java.util.List;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.SPDF.model.api.PDFWithPageNums;
import stirling.software.common.util.GeneralUtils;

@Data
@EqualsAndHashCode(callSuper = true)
public class CropPdfForm extends PDFWithPageNums {

    // Legacy clients omit pageNumbers; keep them cropping every page rather than
    // falling back to parsePageList's single-first-page default.
    @Override
    @Operation(hidden = true)
    public List<Integer> getPageNumbersList(PDDocument doc, boolean oneBased) {
        String pageNumbers = getPageNumbers();
        GeneralUtils.requireValidPageSelection(pageNumbers, doc.getNumberOfPages());
        return GeneralUtils.parsePageList(
                (pageNumbers == null || pageNumbers.isBlank()) ? "all" : pageNumbers,
                doc.getNumberOfPages(),
                oneBased);
    }

    // Crop-specific wording; omitted or blank still means every page.
    @Override
    @Schema(
            description =
                    "Pages to crop (e.g. '1, 3, 5-8' or 'all'). Omit or leave blank for all pages.",
            defaultValue = "all")
    public String getPageNumbers() {
        return super.getPageNumbers();
    }

    @RestForm
    @Schema(
            description = "The x-coordinate of the top-left corner of the crop area",
            type = SchemaType.NUMBER)
    private Float x;

    @RestForm
    @Schema(
            description = "The y-coordinate of the top-left corner of the crop area",
            type = SchemaType.NUMBER)
    private Float y;

    @RestForm
    @Schema(description = "The width of the crop area", type = SchemaType.NUMBER)
    private Float width;

    @RestForm
    @Schema(description = "The height of the crop area", type = SchemaType.NUMBER)
    private Float height;

    @RestForm
    @Schema(
            description = "Whether to remove text outside the crop area (keeps images)",
            type = SchemaType.BOOLEAN)
    private boolean removeDataOutsideCrop = true;

    @RestForm
    @Schema(
            description = "Enable auto-crop to detect and remove white space",
            type = SchemaType.BOOLEAN)
    private boolean autoCrop = false;
}
