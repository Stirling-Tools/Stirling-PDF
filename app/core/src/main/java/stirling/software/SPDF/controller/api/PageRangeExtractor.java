package stirling.software.SPDF.controller.api;

import lombok.experimental.UtilityClass;

import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.PdfSplit;
import stirling.software.jpdfium.model.StorageOptions;

@UtilityClass
class PageRangeExtractor {

    // By default every extract saves a copy of the whole source first.
    private static final StorageOptions READ_SOURCE_FILE =
            StorageOptions.builder().reuseSourceFile(true).build();

    /** Pages are 0-based and inclusive. In-memory edits to {@code source} are not included. */
    PdfDocument extract(PdfDocument source, int from, int to) {
        return PdfSplit.extractPageRange(source, from, to, READ_SOURCE_FILE);
    }
}
