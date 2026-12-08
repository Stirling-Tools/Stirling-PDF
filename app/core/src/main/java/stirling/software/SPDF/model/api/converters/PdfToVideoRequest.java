package stirling.software.SPDF.model.api.converters;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class PdfToVideoRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "The output video format",
            enumeration = {"mp4", "webm"},
            defaultValue = "mp4")
    private String videoFormat = "mp4";

    @RestForm
    @Schema(
            description = "Seconds each page should appear in the video",
            minimum = "1",
            maximum = "30",
            defaultValue = "3")
    private Integer secondsPerPage = 3;

    @RestForm
    @Schema(
            description = "Target video resolution",
            enumeration = {"ORIGINAL", "1080p", "720p", "480p"},
            defaultValue = "ORIGINAL")
    private String resolution = "ORIGINAL";

    @RestForm
    @Schema(
            description = "DPI to render PDF pages before encoding",
            minimum = "72",
            maximum = "500",
            defaultValue = "150")
    private Integer dpi = 150;

    @RestForm
    @Schema(
            description =
                    "Opacity of the watermark (only applied if a watermark text is specified)",
            minimum = "0.0",
            maximum = "1.0",
            defaultValue = "0.1")
    private Float opacity = 0.1f;

    @RestForm
    @Schema(
            description = "Watermark text to overlay on the video. Omit for no watermark.",
            example = "Stirling Software")
    private String watermarkText;
}
