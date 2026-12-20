package stirling.software.proprietary.model.docparse;

import java.util.List;

/**
 * Everything the controller needs to build the report header and the export ZIP. {@code quality} is
 * produced by DocParseService for every outcome; the seven-argument constructor is for summary-only
 * callers and leaves it null.
 */
public record IngestOutcome(
        String documentId,
        int chunksIndexed,
        List<DocChunk> chunks,
        String markdown,
        int pages,
        int sourcePages,
        boolean truncated,
        ParseQualityReport quality) {

    public IngestOutcome(
            String documentId,
            int chunksIndexed,
            List<DocChunk> chunks,
            String markdown,
            int pages,
            int sourcePages,
            boolean truncated) {
        this(documentId, chunksIndexed, chunks, markdown, pages, sourcePages, truncated, null);
    }
}
