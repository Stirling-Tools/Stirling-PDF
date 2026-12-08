package stirling.software.SPDF.model.api.misc;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;
import stirling.software.common.model.api.misc.HighContrastColorCombination;
import stirling.software.common.model.api.misc.ReplaceAndInvert;

@Data
@EqualsAndHashCode(callSuper = true)
public class ReplaceAndInvertColorRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "Replace and Invert color options of a pdf.",
            required = true,
            defaultValue = "HIGH_CONTRAST_COLOR",
            enumeration = {
                "HIGH_CONTRAST_COLOR",
                "CUSTOM_COLOR",
                "FULL_INVERSION",
                "COLOR_SPACE_CONVERSION"
            })
    private ReplaceAndInvert replaceAndInvertOption = ReplaceAndInvert.HIGH_CONTRAST_COLOR;

    @RestForm
    @Schema(
            description =
                    "If HIGH_CONTRAST_COLOR option selected, then pick the default color option for text and background.",
            required = true,
            defaultValue = "WHITE_TEXT_ON_BLACK",
            enumeration = {
                "WHITE_TEXT_ON_BLACK",
                "BLACK_TEXT_ON_WHITE",
                "YELLOW_TEXT_ON_BLACK",
                "GREEN_TEXT_ON_BLACK"
            })
    private HighContrastColorCombination highContrastColorCombination =
            HighContrastColorCombination.WHITE_TEXT_ON_BLACK;

    @RestForm
    @Schema(
            description =
                    "If CUSTOM_COLOR option selected, then pick the custom color for background. "
                            + "Expected color value should be 24bit decimal value of a color")
    private String backGroundColor;

    @RestForm
    @Schema(
            description =
                    "If CUSTOM_COLOR option selected, then pick the custom color for text. "
                            + "Expected color value should be 24bit decimal value of a color")
    private String textColor;
}
