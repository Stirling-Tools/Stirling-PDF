package stirling.software.proprietary.model.api.docparse;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class IngestApiRequest extends PDFFile {

    @Schema(
            description =
                    "Stable identifier for the ingested document; re-ingesting the same id replaces"
                            + " its chunks. Defaults to a content hash of the uploaded bytes.")
    @RestForm
    private String documentId;

    @RestForm
    @Schema(
            description = "Include the input PDF alongside the requested corpus files",
            defaultValue = "true")
    private boolean includeOriginal = true;

    @RestForm
    @Schema(description = "Target chunk size in characters (64-32768)", defaultValue = "512")
    private int chunkSize = 512;

    @RestForm
    @Schema(
            description = "Overlap between adjacent chunks in characters (0-4096)",
            defaultValue = "64")
    private int overlap = 64;

    @RestForm
    @Schema(
            description = "Index the document into the built-in knowledge base",
            defaultValue = "true")
    private boolean index = true;

    @RestForm
    @Schema(
            description =
                    "Also return the parsed document as a markdown file, for delivery to external"
                            + " systems (vector DBs, training corpora)",
            defaultValue = "false")
    private boolean exportMarkdown = false;

    @RestForm
    @Schema(
            description =
                    "Also return the chunks as a JSONL file (one chunk per line with page span and"
                            + " heading breadcrumb), ready for external embedding or indexing",
            defaultValue = "false")
    private boolean exportChunksJsonl = false;
}
