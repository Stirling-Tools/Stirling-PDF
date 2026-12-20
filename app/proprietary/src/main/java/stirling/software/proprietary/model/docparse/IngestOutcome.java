package stirling.software.proprietary.model.docparse;

import java.util.List;

/** Everything the controller needs to build the report header and the export ZIP. */
public record IngestOutcome(
        String documentId,
        int chunksIndexed,
        List<DocChunk> chunks,
        String markdown,
        int pages,
        int sourcePages,
        boolean truncated,
        boolean ocrApplied,
        List<Integer> ocrPages) {

    public IngestOutcome {
        ocrPages = ocrPages == null ? List.of() : List.copyOf(ocrPages);
    }

    /** Compatibility constructor for callers that do not track OCR. */
    public IngestOutcome(
            String documentId,
            int chunksIndexed,
            List<DocChunk> chunks,
            String markdown,
            int pages,
            int sourcePages,
            boolean truncated) {
        this(
                documentId,
                chunksIndexed,
                chunks,
                markdown,
                pages,
                sourcePages,
                truncated,
                false,
                List.of());
    }
}
