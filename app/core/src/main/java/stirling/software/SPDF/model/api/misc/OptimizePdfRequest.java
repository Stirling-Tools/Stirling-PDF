package stirling.software.SPDF.model.api.misc;

import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class OptimizePdfRequest extends PDFFile {

    @RestForm
    @Schema(
            description =
                    "Compression level from 1 (lightest) to 9 (strongest). Or set"
                            + " expectedOutputSize to pick one automatically.",
            type = SchemaType.INTEGER,
            required = true,
            defaultValue = "5",
            enumeration = {"1", "2", "3", "4", "5", "6", "7", "8", "9"})
    private Integer optimizeLevel = 5;

    @Schema(
            description =
                    "Target output size, e.g. '100MB' or '25KB'. When set, the optimization"
                            + " level is chosen automatically to reach it; omit to compress at"
                            + " optimizeLevel.",
            example = "25KB")
    @RestForm
    private String expectedOutputSize;

    @RestForm
    @Schema(
            description = "Whether to linearize the PDF for faster web viewing. Default is false.",
            required = true,
            defaultValue = "false")
    private Boolean linearize = false;

    @RestForm
    @Schema(
            description =
                    "Whether to normalize the PDF content for better compatibility. Default is"
                            + " false.",
            required = true,
            defaultValue = "false")
    private Boolean normalize = false;

    @RestForm
    @Schema(
            description = "Whether to convert the PDF to grayscale. Default is false.",
            required = true,
            defaultValue = "false")
    private Boolean grayscale = false;

    @RestForm
    @Schema(
            description =
                    "Whether to convert images to high-contrast black and white line art. Default is"
                            + " false.",
            defaultValue = "false")
    private Boolean lineArt = false;

    @RestForm
    @Schema(description = "Threshold to use for line art conversion (0-100).", defaultValue = "55")
    private Double lineArtThreshold = 55d;

    @RestForm
    @Schema(
            description =
                    "Edge detection strength to use for line art conversion (1-3): the radius of the"
                            + " edge filter applied before thresholding.",
            defaultValue = "1",
            enumeration = {"1", "2", "3"})
    private Integer lineArtEdgeLevel = 1;
}
