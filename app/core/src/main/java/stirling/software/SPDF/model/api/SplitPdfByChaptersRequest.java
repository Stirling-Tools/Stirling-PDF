package stirling.software.SPDF.model.api;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

/** Optional fields default to what the split-by-chapters tool in the web UI sends. */
@Data
@EqualsAndHashCode(callSuper = false)
public class SplitPdfByChaptersRequest extends PDFFile {
    @RestForm
    @Schema(description = "Whether to include Metadata or not", defaultValue = "false")
    private Boolean includeMetadata = false;

    @RestForm
    @Schema(description = "Whether to allow duplicates or not", defaultValue = "false")
    private Boolean allowDuplicates = false;

    @RestForm
    @Schema(
            description =
                    "Maximum bookmark nesting level to split on: 0 splits on top-level bookmarks"
                            + " only, 1 also on their children, and so on",
            minimum = "0",
            defaultValue = "1")
    private Integer bookmarkLevel = 1;
}
