package stirling.software.SPDF.model.api.general;

import io.swagger.v3.oas.annotations.media.Schema;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.SPDF.model.api.MultiplePDFFiles;

@Data
@EqualsAndHashCode(callSuper = true)
public class MergePdfsRequest extends MultiplePDFFiles {

    @Schema(
            description = "The type of sorting to be applied on the input files before merging.",
            allowableValues = {
                "orderProvided",
                "byFileName",
                "byDateModified",
                "byDateCreated",
                "byPDFTitle"
            },
            requiredMode = Schema.RequiredMode.REQUIRED,
            defaultValue = "orderProvided")
    private String sortType = "orderProvided";

    @Schema(
            description =
                    "Flag indicating whether to remove certification signatures from the merged"
                            + " PDF. If true, all certification signatures will be removed from the"
                            + " final merged document.",
            requiredMode = Schema.RequiredMode.REQUIRED,
            defaultValue = "true")
    private Boolean removeCertSign = true;

    @Schema(
            description =
                    "Flag indicating whether to generate a table of contents for the merged PDF. If true, a table of contents will be created using the input filenames as chapter names.",
            requiredMode = Schema.RequiredMode.NOT_REQUIRED,
            defaultValue = "false")
    private boolean generateBookmarks = false;

    @Schema(
            description =
                    "Flag indicating whether to generate a table of contents page for the merged PDF. If true, the table of contents page will be generated as the first page of the document.",
            requiredMode = Schema.RequiredMode.NOT_REQUIRED,
            defaultValue = "false")
    private boolean generateTocPage = false;

    @Schema(
            description =
                    "Deprecated. Use generateBookmarks instead. Still accepted so that existing requests keep generating bookmarks.",
            requiredMode = Schema.RequiredMode.NOT_REQUIRED)
    private Boolean generateToc;

    @Schema(
            description =
                    "JSON array of client-provided IDs for each uploaded file (same order as fileInput)",
            requiredMode = Schema.RequiredMode.NOT_REQUIRED)
    private String clientFileIds;

    @Schema(
            description =
                    "Flag indicating whether to interleave (alternate) pages across the input PDFs"
                            + " instead of concatenating them sequentially (e.g., page 1 of file 1,"
                            + " page 1 of file 2, page 2 of file 1, ...).",
            requiredMode = Schema.RequiredMode.NOT_REQUIRED,
            defaultValue = "false")
    private boolean interleave = false;

    @Schema(
            description =
                    "When interleave is true, reverses the page order of every second input file"
                            + " (2nd, 4th, ...) before interleaving. Useful for merging single-sided"
                            + " duplex scans where back pages were scanned in reverse order.",
            requiredMode = Schema.RequiredMode.NOT_REQUIRED,
            defaultValue = "false")
    private boolean reverseEvenFiles = false;
}
