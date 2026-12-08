package stirling.software.SPDF.model.api.misc;

import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import jakarta.validation.constraints.NotNull;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

@Data
@EqualsAndHashCode
public class ScannerEffectRequest {
    public enum Quality {
        low,
        medium,
        high
    }

    public enum Rotation {
        none,
        slight,
        moderate,
        severe
    }

    public enum Colorspace {
        grayscale,
        color
    }

    @RestForm
    @Schema(
            description = "PDF file to process",
            required = true,
            type = SchemaType.STRING,
            format = "binary")
    @NotNull(message = "File input is required")
    private FileUpload fileInput;

    @RestForm
    @Schema(
            description = "Scan quality preset, used unless advancedEnabled is true",
            example = "high")
    @NotNull(message = "Quality is required")
    private Quality quality = Quality.high;

    @RestForm
    @Schema(description = "Rotation preset", example = "none")
    @NotNull(message = "Rotation is required")
    private Rotation rotation = Rotation.slight;

    @RestForm
    @Schema(description = "Colorspace for output image", example = "grayscale")
    private Colorspace colorspace = Colorspace.grayscale;

    @RestForm
    @Schema(
            description =
                    "Use brightness, contrast, blur, noise and resolution instead of the"
                            + " quality preset. Border, rotation, colorspace and yellowish always"
                            + " apply.",
            example = "false")
    private boolean advancedEnabled = false;

    @RestForm
    @Schema(
            description = "Brightness multiplier (1.0 = no change). Needs advancedEnabled=true.",
            example = "1.0")
    private float brightness = 1.0f;

    @RestForm
    @Schema(
            description = "Contrast multiplier (1.0 = no change). Needs advancedEnabled=true.",
            example = "1.0")
    private float contrast = 1.0f;

    @RestForm
    @Schema(
            description = "Blur amount (0 = none, higher = more blur). Needs advancedEnabled=true.",
            example = "1.0")
    private float blur = 1.0f;

    @RestForm
    @Schema(
            description =
                    "Noise amount (0 = none, higher = more noise). Needs advancedEnabled=true.",
            example = "8.0")
    private float noise = 8.0f;

    @RestForm
    @Schema(
            description = "Rendering resolution in DPI. Needs advancedEnabled=true.",
            example = "300")
    private int resolution = 300;

    @RestForm
    @Schema(description = "Border thickness in pixels", example = "20")
    private int border = 20;

    @RestForm
    @Schema(description = "Base rotation in degrees", example = "0")
    private int rotate = 0;

    @RestForm
    @Schema(description = "Random rotation variance in degrees", example = "2")
    private int rotateVariance = 2;

    @RestForm
    @Schema(description = "Simulate yellowed paper", example = "false")
    private boolean yellowish = false;

    public int getRotationValue() {
        return switch (rotation) {
            case none -> 0;
            case slight -> 2;
            case moderate -> 5;
            case severe -> 8;
        };
    }

    public void applyHighQualityPreset() {
        this.blur = 0.10f;
        this.noise = 1.0f;
        this.brightness = 1.03f;
        this.contrast = 1.06f;
        this.resolution = 150;
    }

    public void applyMediumQualityPreset() {
        this.blur = 0.10f;
        this.noise = 1.0f;
        this.brightness = 1.06f;
        this.contrast = 1.12f;
        this.resolution = 100;
    }

    public void applyLowQualityPreset() {
        this.blur = 0.9f;
        this.noise = 2.5f;
        this.brightness = 1.08f;
        this.contrast = 1.15f;
        this.resolution = 75;
    }

    public MultipartFile getFileInput() {
        return MultipartFiles.of(fileInput);
    }
}
