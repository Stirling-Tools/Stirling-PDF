package stirling.software.SPDF.model.api.general;

import java.util.List;

import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

@Data
@EqualsAndHashCode(callSuper = true)
public class OverlayPdfsRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "PDFs drawn onto the base PDF's pages, in the order set by overlayMode",
            required = true)
    private List<FileUpload> overlayFiles;

    @RestForm
    @Schema(
            description =
                    "SequentialOverlay uses each overlay file's pages in order and repeats as"
                            + " needed. With multiple files it starts with the second file, proceeds"
                            + " through the remaining files, then wraps to the first (e.g. B, A for"
                            + " files [A, B]). A single file repeats from its first page."
                            + " InterleavedOverlay takes each overlay file"
                            + " in turn. FixedRepeatOverlay uses counts.",
            enumeration = {"SequentialOverlay", "InterleavedOverlay", "FixedRepeatOverlay"},
            required = true)
    private String overlayMode;

    @RestForm
    @Schema(description = "FixedRepeatOverlay only: one repeat count per overlay file")
    private int[] counts;

    @RestForm
    @Schema(
            description = "0 = foreground (over the content), 1 = background (behind it)",
            enumeration = {"0", "1"},
            required = true,
            type = SchemaType.NUMBER)
    private int overlayPosition;

    public MultipartFile[] getOverlayFiles() {
        return overlayFiles == null
                ? null
                : MultipartFiles.of(overlayFiles).toArray(new MultipartFile[0]);
    }

    public void setOverlayFiles(MultipartFile[] overlayFiles) {
        this.overlayFiles =
                overlayFiles == null
                        ? null
                        : new java.util.ArrayList<>(java.util.List.of(overlayFiles));
    }
}
