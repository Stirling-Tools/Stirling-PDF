package stirling.software.SPDF.controller.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.CALLS_REAL_METHODS;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;

import java.nio.file.Path;

import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSNull;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDDocumentOutline;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDOutlineItem;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.MockedStatic;

import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.PdfSplit;
import stirling.software.jpdfium.model.StorageOptions;

class PageRangeExtractorTest {

    @TempDir Path tempDir;
    private Path pdf;
    private Path output;

    @BeforeEach
    void setUp() {
        pdf = tempDir.resolve("source.pdf");
        output = tempDir.resolve("output.pdf");
    }

    @Test
    void copiesPagesStraightFromTheSourceFile() throws Exception {
        try (PDDocument doc = fivePages()) {
            doc.save(pdf.toFile());
        }

        try (MockedStatic<PdfSplit> split = mockStatic(PdfSplit.class, CALLS_REAL_METHODS);
                PdfDocument source = PdfDocument.open(pdf)) {
            PageRangeExtractor.extractToFile(source, 1, 3, output);

            split.verify(
                    () ->
                            PdfSplit.extractPageRangeToFile(
                                    eq(pdf.toAbsolutePath()),
                                    eq(1),
                                    eq(3),
                                    eq(output),
                                    argThat(StorageOptions::reuseSourceFile)));
        }
        assertOutputHasPages(3);
    }

    @Test
    void keepsBookmarksWithoutCopyingTheSourceFirst() throws Exception {
        try (PDDocument doc = fivePages()) {
            PDOutlineItem item = new PDOutlineItem();
            item.setTitle("Chapter");
            item.setDestination(doc.getPage(2));
            PDDocumentOutline outline = new PDDocumentOutline();
            outline.addLast(item);
            doc.getDocumentCatalog().setDocumentOutline(outline);
            doc.save(pdf.toFile());
        }

        try (MockedStatic<PdfSplit> split = mockStatic(PdfSplit.class, CALLS_REAL_METHODS);
                PdfDocument source = PdfDocument.open(pdf)) {
            PageRangeExtractor.extractToFile(source, 1, 3, output);

            split.verify(
                    () -> PdfSplit.extractPageRangeToFile(any(), eq(1), eq(3), any(), any()),
                    never());
            split.verify(
                    () ->
                            PdfSplit.extractPageRange(
                                    eq(source),
                                    eq(1),
                                    eq(3),
                                    argThat(StorageOptions::reuseSourceFile)));
        }
        try (PdfDocument part = PdfDocument.open(output)) {
            assertThat(part.bookmarks())
                    .singleElement()
                    .satisfies(
                            bookmark -> {
                                assertThat(bookmark.title()).isEqualTo("Chapter");
                                assertThat(bookmark.pageIndex()).isEqualTo(1);
                            });
        }
    }

    @Test
    void stillExtractsWhenThePageTreeHasAMissingPage() throws Exception {
        try (PDDocument doc = fivePages()) {
            COSArray kids =
                    doc.getDocumentCatalog().getPages().getCOSObject().getCOSArray(COSName.KIDS);
            kids.set(2, COSNull.NULL);
            doc.save(pdf.toFile());
        }

        try (PdfDocument source = PdfDocument.open(pdf)) {
            PageRangeExtractor.extractToFile(source, 3, 4, output);
        }
        assertOutputHasPages(2);
    }

    private static PDDocument fivePages() {
        PDDocument doc = new PDDocument();
        for (int i = 0; i < 5; i++) {
            doc.addPage(new PDPage());
        }
        return doc;
    }

    private void assertOutputHasPages(int pages) {
        try (PdfDocument part = PdfDocument.open(output)) {
            assertThat(part.pageCount()).isEqualTo(pages);
        }
    }
}
