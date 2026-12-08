package stirling.software.SPDF.model.api.converters;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.SPDF.model.api.PDFWithPageNums;

@Data
@EqualsAndHashCode(callSuper = true)
public class ConvertToImageRequest extends PDFWithPageNums {

    public static final int DEFAULT_DPI = 300;

    @RestForm
    @Schema(
            description = "The output image format",
            defaultValue = "png",
            enumeration = {"png", "jpeg", "jpg", "gif", "webp"},
            required = true)
    private String imageFormat = "png";

    @RestForm
    @Schema(
            description =
                    "Choose between a single image containing all pages or separate images for each"
                            + " page",
            defaultValue = "multiple",
            enumeration = {"single", "multiple"},
            required = true)
    private String singleOrMultiple = "multiple";

    @RestForm
    @Schema(
            description = "The color type of the output image(s)",
            defaultValue = "color",
            enumeration = {"color", "greyscale", "blackwhite"},
            required = true)
    private String colorType = "color";

    @RestForm
    @Schema(
            description = "The DPI (dots per inch) for the output image(s)",
            defaultValue = "300",
            required = true)
    private Integer dpi = DEFAULT_DPI;

    @RestForm
    @Schema(
            description = "Include annotations such as comments in the output image(s)",
            defaultValue = "false")
    private Boolean includeAnnotations = false;
}
