package stirling.software.SPDF.model.api.converters;

import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.media.Schema.RequiredMode;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.SPDF.model.api.PDFWithPageNums;

/** Pages to read tables from, and how sure a grid must look to count as one. */
@Data
@EqualsAndHashCode(callSuper = true)
public class TableExtractionRequest extends PDFWithPageNums {

    @Schema(
            description =
                    "How sure a grid must look to count as a table. STRICT leaves out the most"
                            + " page headers, letterheads and chart labels, and the odd small"
                            + " table; LENIENT keeps nearly every table, and more of those;"
                            + " BALANCED is between.",
            allowableValues = {"STRICT", "BALANCED", "LENIENT"},
            defaultValue = "BALANCED",
            requiredMode = RequiredMode.NOT_REQUIRED)
    private TableDetection tableDetection = TableDetection.BALANCED;

    public enum TableDetection {
        STRICT,
        BALANCED,
        LENIENT
    }
}
