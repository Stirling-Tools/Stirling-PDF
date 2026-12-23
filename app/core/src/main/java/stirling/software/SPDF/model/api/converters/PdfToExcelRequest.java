package stirling.software.SPDF.model.api.converters;

import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.media.Schema.RequiredMode;

import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class PdfToExcelRequest extends TableExtractionRequest {

    @Schema(
            description =
                    "How the workbook is split into sheets. TABLE puts each table on its own"
                            + " sheet; PAGE puts each page on its own sheet; SINGLE puts the whole"
                            + " document on one sheet.",
            defaultValue = "TABLE",
            requiredMode = RequiredMode.NOT_REQUIRED)
    private SheetLayout sheetLayout = SheetLayout.TABLE;

    public enum SheetLayout {
        TABLE,
        PAGE,
        SINGLE
    }
}
