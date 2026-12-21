package stirling.software.SPDF.model.api.security;

import org.springframework.web.multipart.MultipartFile;

import io.swagger.v3.oas.annotations.media.Schema;

import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

/** Optional fields default to what the add-watermark tool in the web UI sends. */
@Data
@EqualsAndHashCode(callSuper = true)
public class AddWatermarkRequest extends PDFFile {

    @Schema(
            description =
                    "The watermark type (text or image). When omitted, image is used if"
                            + " watermarkImage is supplied, otherwise text.",
            allowableValues = {"text", "image"})
    private String watermarkType;

    @Schema(description = "The watermark text, required when watermarkType is text")
    private String watermarkText;

    @Schema(description = "The watermark image, required when watermarkType is image")
    private MultipartFile watermarkImage;

    @Schema(
            description =
                    "Deprecated and ignored: fallback fonts are selected automatically for each"
                            + " character. Kept for backwards compatibility.",
            allowableValues = {"roman", "arabic", "japanese", "korean", "chinese", "thai"},
            defaultValue = "roman",
            deprecated = true)
    private String alphabet = "roman";

    @Schema(
            description = "Text size in points; for an image watermark, the image height",
            defaultValue = "12")
    @DecimalMin(value = "1.0", message = "Font size must be at least 1.0")
    private float fontSize = 12f;

    @Schema(description = "The rotation of the watermark in degrees", defaultValue = "0")
    private float rotation = 0f;

    @Schema(description = "The opacity of the watermark (0.0 - 1.0)", defaultValue = "0.5")
    private float opacity = 0.5f;

    @Schema(
            description = "Hex colour of the watermark text, e.g. #FF0000",
            defaultValue = "#d3d3d3")
    private String customColor = "#d3d3d3";

    @Schema(
            description =
                    "Turn pages into images so the watermark is hard to remove; text"
                            + " becomes unselectable",
            defaultValue = "false")
    private Boolean convertPDFToImage = false;

    @Schema(description = "The width spacer between watermark elements", defaultValue = "50")
    @Min(value = 0, message = "Width spacer must be non-negative")
    private int widthSpacer = 50;

    @Schema(description = "The height spacer between watermark elements", defaultValue = "50")
    @Min(value = 0, message = "Height spacer must be non-negative")
    private int heightSpacer = 50;
}
