package stirling.software.SPDF.model.api.misc;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.SPDF.model.api.PDFWithPageNums;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

/** Optional fields default to what the add-stamp tool in the web UI sends. */
@Data
@EqualsAndHashCode(callSuper = true)
public class AddStampRequest extends PDFWithPageNums {

    @RestForm
    @Schema(
            description =
                    "The stamp type (text, image or qr). When omitted, image is used if"
                            + " stampImage is supplied, otherwise text.",
            enumeration = {"text", "image", "qr"})
    private String stampType;

    @Schema(
            description =
                    "The stamp text, or the QR code content when stampType is qr; required when"
                            + " stampType is text or qr. For text stamps only, \\n starts a new"
                            + " line; QR content keeps the literal sequence. Both support @page,"
                            + " @total_pages, @date, @date{dd/MM/yyyy}, @time,"
                            + " @filename, @title, @author and @uuid (@@ for a literal @).")
    @RestForm
    private String stampText;

    @RestForm
    @Schema(description = "The stamp image, required when stampType is image")
    private FileUpload stampImage;

    @RestForm
    @Schema(
            description =
                    "Where to place the stamp on a 3x3 grid: 1=top-left, 2=top-center,"
                            + " 3=top-right, 4=middle-left, 5=center, 6=middle-right,"
                            + " 7=bottom-left, 8=bottom-center, 9=bottom-right",
            enumeration = {"1", "2", "3", "4", "5", "6", "7", "8", "9"},
            defaultValue = "5")
    private int position = 5;

    @Schema(
            description =
                    "Text size in points; for an image stamp, the image height (width keeps"
                            + " its aspect ratio)",
            defaultValue = "40")
    @RestForm
    private float fontSize = 40f;

    @RestForm
    @Schema(description = "The opacity of the stamp (0.0 - 1.0)", defaultValue = "0.5")
    private float opacity = 0.5f;

    @RestForm
    @Schema(description = "Hex colour of the stamp text, e.g. #FF0000", defaultValue = "#d3d3d3")
    private String customColor = "#d3d3d3";

    @RestForm
    @Schema(description = "The rotation of the stamp in degrees", defaultValue = "0")
    private float rotation = 0f;

    @Schema(
            description = "Font script matching stampText; roman for Latin text",
            enumeration = {"roman", "arabic", "japanese", "korean", "chinese", "thai"},
            defaultValue = "roman")
    @RestForm
    private String alphabet = "roman";

    @Schema(
            description =
                    "X in PDF user-space points. When both overrides are nonnegative, replaces"
                            + " position. Image and QR positions are clamped to the media box using"
                            + " the unrotated stamp size; text positions are not clamped. -1 = not set.",
            defaultValue = "-1")
    @RestForm
    private float overrideX = -1f;

    @Schema(
            description =
                    "Y in PDF user-space points. When both overrides are nonnegative, replaces"
                            + " position. Image and QR positions are clamped to the media box using"
                            + " the unrotated stamp size; text positions are not clamped. -1 = not set.",
            defaultValue = "-1")
    @RestForm
    private float overrideY = -1f;

    @RestForm
    @Schema(
            description = "Margin between the stamp and the page edge when placed by position",
            enumeration = {"small", "medium", "large", "x-large"},
            defaultValue = "medium")
    private String customMargin = "medium";

    public MultipartFile getStampImage() {
        return MultipartFiles.of(stampImage);
    }
}
