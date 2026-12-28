package stirling.software.SPDF.controller.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.CALLS_REAL_METHODS;
import static org.mockito.Mockito.mockStatic;

import java.nio.file.Path;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.MockedStatic;

import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.PdfSplit;
import stirling.software.jpdfium.model.StorageOptions;

class PageRangeExtractorTest {

    @TempDir Path tempDir;

    @Test
    void readsPagesFromTheSourceFileInsteadOfCopyingIt() throws Exception {
        Path pdf = tempDir.resolve("source.pdf");
        try (PDDocument doc = new PDDocument()) {
            for (int i = 0; i < 5; i++) {
                doc.addPage(new PDPage());
            }
            doc.save(pdf.toFile());
        }

        try (MockedStatic<PdfSplit> split = mockStatic(PdfSplit.class, CALLS_REAL_METHODS);
                PdfDocument source = PdfDocument.open(pdf);
                PdfDocument part = PageRangeExtractor.extract(source, 1, 3)) {
            assertThat(part.pageCount()).isEqualTo(3);
            split.verify(
                    () ->
                            PdfSplit.extractPageRange(
                                    eq(source),
                                    eq(1),
                                    eq(3),
                                    argThat(StorageOptions::reuseSourceFile)));
        }
    }

    @Test
    void writesBookmarkFreeRangeStraightFromTheSourceFile() throws Exception {
        Path pdf = tempDir.resolve("source.pdf");
        try (PDDocument doc = new PDDocument()) {
            for (int i = 0; i < 5; i++) {
                doc.addPage(new PDPage());
            }
            doc.save(pdf.toFile());
        }
        Path output = tempDir.resolve("output.pdf");

        try (MockedStatic<PdfSplit> split = mockStatic(PdfSplit.class, CALLS_REAL_METHODS);
                PdfDocument source = PdfDocument.open(pdf)) {
            PageRangeExtractor.extractToFile(source, 1, 3, output, false);

            split.verify(
                    () ->
                            PdfSplit.extractPageRangeToFile(
                                    eq(pdf.toAbsolutePath()),
                                    eq(1),
                                    eq(3),
                                    eq(output),
                                    argThat(
                                            options ->
                                                    options.reuseSourceFile()
                                                            && !options.durable())));
        }
        try (PdfDocument part = PdfDocument.open(output)) {
            assertThat(part.pageCount()).isEqualTo(3);
        }
    }
}
