package stirling.software.SPDF.controller.api;

import java.io.IOException;
import java.nio.file.Path;
import java.util.List;

import lombok.experimental.UtilityClass;
import lombok.extern.slf4j.Slf4j;

import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.PdfSplit;
import stirling.software.jpdfium.exception.JPDFiumException;
import stirling.software.jpdfium.model.SaveOptions;
import stirling.software.jpdfium.model.StorageOptions;

@Slf4j
@UtilityClass
class PageRangeExtractor {

    // By default every extract saves a copy of the whole source first and flushes it to disk.
    private static final StorageOptions READ_SOURCE_FILE =
            StorageOptions.builder().reuseSourceFile(true).durable(false).build();

    /**
     * Writes pages {@code from..to} to {@code output}. Pages are 0-based and inclusive. In-memory
     * edits to {@code source} are not included.
     */
    /** Extracts several non-overlapping page ranges straight from the source file in one batch. */
    void extractRangesToFiles(PdfDocument source, List<int[]> ranges, List<Path> outputs)
            throws IOException {
        PdfSplit.extractPageRangesToFiles(source.sourcePath(), ranges, outputs, READ_SOURCE_FILE);
    }

    void extractToFile(PdfDocument source, int from, int to, Path output) {
        if (source.bookmarks().isEmpty() && copyWithoutBookmarks(source, from, to, output)) {
            return;
        }
        try (PdfDocument part = PdfSplit.extractPageRange(source, from, to, READ_SOURCE_FILE)) {
            part.saveTo(output, SaveOptions.ephemeral());
        }
    }

    /** The fastest route, but it drops bookmarks and refuses a source with a missing page. */
    private boolean copyWithoutBookmarks(PdfDocument source, int from, int to, Path output) {
        try {
            PdfSplit.extractPageRangeToFile(
                    source.sourcePath(), from, to, output, READ_SOURCE_FILE);
            return true;
        } catch (IOException | JPDFiumException e) {
            log.debug("Could not copy pages {}-{} directly", from, to, e);
            return false;
        }
    }
}
