package stirling.software.SPDF.model.api.converters;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;
import lombok.Getter;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class ConvertPdfToEpubRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "Detect headings that look like chapters and insert EPUB page breaks.",
            enumeration = {"true", "false"},
            defaultValue = "true")
    private Boolean detectChapters = Boolean.TRUE;

    @RestForm
    @Schema(
            description = "Choose an output profile optimized for the reader device.",
            enumeration = {"TABLET_PHONE_IMAGES", "KINDLE_EINK_TEXT"},
            defaultValue = "TABLET_PHONE_IMAGES")
    private TargetDevice targetDevice = TargetDevice.TABLET_PHONE_IMAGES;

    @RestForm
    @Schema(
            description = "Choose the output format for the ebook.",
            enumeration = {"EPUB", "AZW3"},
            defaultValue = "EPUB")
    private OutputFormat outputFormat = OutputFormat.EPUB;

    public enum TargetDevice {
        TABLET_PHONE_IMAGES,
        KINDLE_EINK_TEXT
    }

    @Getter
    public enum OutputFormat {
        EPUB("epub", "application/epub+zip"),
        AZW3("azw3", "application/vnd.amazon.ebook");

        private final String extension;
        private final String mediaType;

        OutputFormat(String extension, String mediaType) {
            this.extension = extension;
            this.mediaType = mediaType;
        }
    }
}
