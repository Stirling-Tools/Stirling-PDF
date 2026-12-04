package stirling.software.SPDF.model.api.converters;

import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.media.Schema.RequiredMode;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.SPDF.model.api.PDFWithPageNums;

@Data
@EqualsAndHashCode(callSuper = true)
public class PdfToCsvRequest extends PDFWithPageNums {

    @Schema(
            description =
                    "Return every table in one CSV file, separated by a blank line, instead of one"
                            + " CSV per table (zipped when there is more than one)",
            defaultValue = "false",
            requiredMode = RequiredMode.NOT_REQUIRED)
    private boolean singleFile = false;
}
