package stirling.software.SPDF.model.api.general;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import com.fasterxml.jackson.annotation.JsonProperty;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class PosterPdfRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "Target page size for output chunks (e.g., 'A4', 'Letter', 'A3')",
            required = true,
            enumeration = {"A4", "Letter", "A3", "A5", "Legal", "Tabloid"})
    private String pageSize = "A4";

    @RestForm
    @Min(value = 1, message = "xFactor must be at least 1")
    @Max(value = 10, message = "xFactor must not exceed 10")
    private int xFactor = 2;

    @RestForm
    @Min(value = 1, message = "yFactor must be at least 1")
    @Max(value = 10, message = "yFactor must not exceed 10")
    private int yFactor = 2;

    @RestForm
    @Schema(description = "Split right-to-left instead of left-to-right", defaultValue = "false")
    private boolean rightToLeft = false;

    @JsonProperty("xFactor")
    @Schema(
            description = "Horizontal decimation factor (how many columns to split into)",
            defaultValue = "2",
            minimum = "1",
            maximum = "10")
    public int getXFactor() {
        return xFactor;
    }

    @JsonProperty("xFactor")
    public void setXFactor(int xFactor) {
        this.xFactor = xFactor;
    }

    @JsonProperty("yFactor")
    @Schema(
            description = "Vertical decimation factor (how many rows to split into)",
            defaultValue = "2",
            minimum = "1",
            maximum = "10")
    public int getYFactor() {
        return yFactor;
    }

    @JsonProperty("yFactor")
    public void setYFactor(int yFactor) {
        this.yFactor = yFactor;
    }
}
