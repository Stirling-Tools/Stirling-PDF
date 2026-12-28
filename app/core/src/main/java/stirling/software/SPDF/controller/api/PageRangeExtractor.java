package stirling.software.SPDF.controller.api;

import java.io.IOException;
import java.nio.file.Path;

import lombok.experimental.UtilityClass;

import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.PdfSplit;
import stirling.software.jpdfium.model.SaveOptions;
import stirling.software.jpdfium.model.StorageOptions;

@UtilityClass
class PageRangeExtractor {

    // By default every extract saves a copy of the whole source first. The output is consumed
    // and deleted in this process, so neither the source snapshot nor the extracted part needs
    // crash durability.
    private static final StorageOptions READ_SOURCE_FILE =
            StorageOptions.builder().reuseSourceFile(true).durable(false).build();

    /** Pages are 0-based and inclusive. In-memory edits to {@code source} are not included. */
    PdfDocument extract(PdfDocument source, int from, int to) {
        return PdfSplit.extractPageRange(source, from, to, READ_SOURCE_FILE);
    }

    /**
     * Writes pages {@code from..to} to {@code output}. Bookmark-free sources go straight from the
     * source file to the output in one native pass; sources carrying an outline are remapped by
     * PDFium. In-memory edits to {@code source} are not included.
     */
    void extractToFile(PdfDocument source, int from, int to, Path output, boolean preserveBookmarks)
            throws IOException {
        if (!preserveBookmarks && source.sourcePath() != null) {
            PdfSplit.extractPageRangeToFile(
                    source.sourcePath(), from, to, output, READ_SOURCE_FILE);
            return;
        }
        try (PdfDocument part = extract(source, from, to)) {
            part.saveTo(output, SaveOptions.ephemeral());
        }
    }
}
