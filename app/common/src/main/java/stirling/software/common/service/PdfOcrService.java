package stirling.software.common.service;

import java.io.IOException;
import java.nio.file.Path;
import java.util.Set;

/**
 * Seam for adding an OCR text layer to a PDF. Implementations write a new PDF and must not modify
 * the input, because callers keep the original for their own output.
 */
public interface PdfOcrService {

    /** True when an OCR engine and an installed language pack can run here. */
    boolean isAvailable();

    /**
     * Writes a copy of {@code input} to {@code output} with the listed 1-based {@code pages}
     * replaced by an OCR text layer; other pages are copied unchanged.
     *
     * @return the 1-based pages that actually received an OCR text layer
     */
    Set<Integer> ocr(Path input, Path output, Set<Integer> pages) throws IOException;
}
