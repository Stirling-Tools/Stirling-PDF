package stirling.software.SPDF.controller.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.multipart.MultipartFile;

import stirling.software.SPDF.model.api.SplitPdfBySectionsRequest;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class SplitPdfBySectionsControllerTest {

    @TempDir Path tempDir;
    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @Mock private TempFileManager tempFileManager;
    @InjectMocks private SplitPdfBySectionsController controller;

    @BeforeEach
    void setUp() throws IOException {
        lenient()
                .when(tempFileManager.createManagedTempFile(anyString()))
                .thenAnswer(
                        inv -> {
                            File f =
                                    Files.createTempFile("test", inv.<String>getArgument(0))
                                            .toFile();
                            TempFile tf = mock(TempFile.class);
                            lenient().when(tf.getFile()).thenReturn(f);
                            lenient().when(tf.getPath()).thenReturn(f.toPath());
                            return tf;
                        });
        when(tempFileManager.createTempFile(anyString()))
                .thenAnswer(
                        inv -> {
                            String suffix = inv.getArgument(0);
                            return Files.createTempFile(tempDir, "test", suffix).toFile();
                        });
    }

    private byte[] createPdf(int numPages) throws IOException {
        try (PDDocument doc = new PDDocument()) {
            for (int i = 0; i < numPages; i++) {
                doc.addPage(new PDPage(PDRectangle.A4));
            }
            Path pdfPath = tempDir.resolve("input_" + numPages + ".pdf");
            doc.save(pdfPath.toFile());
            return Files.readAllBytes(pdfPath);
        }
    }

    private void setupFactory() throws IOException {
        when(pdfDocumentFactory.load(any(MultipartFile.class)))
                .thenAnswer(inv -> Loader.loadPDF(((MultipartFile) inv.getArgument(0)).getBytes()));
        when(pdfDocumentFactory.createNewDocumentBasedOnOldDocument(any(PDDocument.class)))
                .thenAnswer(inv -> new PDDocument());
        when(pdfDocumentFactory.createNewDocument()).thenAnswer(inv -> new PDDocument());
    }

    private static final int LABEL_COLOR_STEP = 25;

    private byte[] createBookletScanPdf(int[][] spreads) throws IOException {
        try (PDDocument doc = new PDDocument()) {
            for (int[] spread : spreads) {
                PDPage page = new PDPage(new PDRectangle(842f, 595f));
                doc.addPage(page);
                try (PDPageContentStream contentStream = new PDPageContentStream(doc, page)) {
                    fillHalf(contentStream, 0, spread[0]);
                    fillHalf(contentStream, 421, spread[1]);
                }
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            doc.save(out);
            return out.toByteArray();
        }
    }

    private void fillHalf(PDPageContentStream contentStream, float x, int label)
            throws IOException {
        fillRect(contentStream, x, 0, 421, 595, label);
    }

    private void fillRect(
            PDPageContentStream contentStream,
            float x,
            float y,
            float width,
            float height,
            int label)
            throws IOException {
        contentStream.setNonStrokingColor(new Color(label * LABEL_COLOR_STEP, 0, 0));
        contentStream.addRect(x, y, width, height);
        contentStream.fill();
    }

    private int labelAt(BufferedImage image, float xFraction, float yFraction) {
        int x = Math.min(image.getWidth() - 1, Math.round(image.getWidth() * xFraction));
        int y = Math.min(image.getHeight() - 1, Math.round(image.getHeight() * yFraction));
        return Math.round(new Color(image.getRGB(x, y)).getRed() / (float) LABEL_COLOR_STEP);
    }

    private byte[] readResource(Resource resource) throws IOException {
        try (var inputStream = resource.getInputStream()) {
            return inputStream.readAllBytes();
        }
    }

    private List<Integer> pageLabels(byte[] pdfBytes) throws IOException {
        try (PDDocument doc = Loader.loadPDF(pdfBytes)) {
            PDFRenderer renderer = new PDFRenderer(doc);
            List<Integer> labels = new ArrayList<>();
            for (int page = 0; page < doc.getNumberOfPages(); page++) {
                BufferedImage image = renderer.renderImageWithDPI(page, 72);
                int rgb = image.getRGB(image.getWidth() / 2, image.getHeight() / 2);
                labels.add(Math.round(new Color(rgb).getRed() / (float) LABEL_COLOR_STEP));
            }
            return labels;
        }
    }

    private Map<String, byte[]> readZipEntries(Resource resource) throws IOException {
        Map<String, byte[]> entries = new LinkedHashMap<>();
        try (ZipInputStream zip = new ZipInputStream(resource.getInputStream())) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                entries.put(entry.getName(), zip.readAllBytes());
            }
        }
        return entries;
    }

    @Test
    @DisplayName(
            "Should re-order the halves of a scanned 8-page booklet into one reading-order PDF")
    void shouldReorderBookletScanMerged() throws Exception {
        byte[] pdfBytes = createBookletScanPdf(new int[][] {{8, 1}, {2, 7}, {6, 3}, {4, 5}});
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SplitPdfBySectionsRequest request = new SplitPdfBySectionsRequest();
        request.setFileInput(file);
        request.setHorizontalDivisions(4);
        request.setVerticalDivisions(3);
        request.setMerge(true);
        request.setSplitMode("BOOKLET_SCAN");
        request.setPageNumbers("1-2");

        setupFactory();

        var response = controller.splitPdf(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(pageLabels(readResource(response.getBody())))
                .containsExactly(1, 2, 3, 4, 5, 6, 7, 8);
    }

    @Test
    @DisplayName("Should re-order the halves of a scanned booklet into numbered single-page PDFs")
    void shouldReorderBookletScanIntoZip() throws Exception {
        byte[] pdfBytes = createBookletScanPdf(new int[][] {{4, 1}, {2, 3}});
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SplitPdfBySectionsRequest request = new SplitPdfBySectionsRequest();
        request.setFileInput(file);
        request.setMerge(false);
        request.setSplitMode("BOOKLET_SCAN");

        setupFactory();

        var response = controller.splitPdf(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        Map<String, byte[]> entries = readZipEntries(response.getBody());
        assertThat(entries.keySet())
                .containsExactly("input_1.pdf", "input_2.pdf", "input_3.pdf", "input_4.pdf");
        List<Integer> labels = new ArrayList<>();
        for (byte[] entryBytes : entries.values()) {
            labels.addAll(pageLabels(entryBytes));
        }
        assertThat(labels).containsExactly(1, 2, 3, 4);
    }

    @Test
    @DisplayName("Should re-order an odd number of scanned spreads into reading order")
    void shouldReorderOddSpreadCountBookletScan() throws Exception {
        byte[] pdfBytes = createBookletScanPdf(new int[][] {{6, 1}, {2, 5}, {4, 3}});
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SplitPdfBySectionsRequest request = new SplitPdfBySectionsRequest();
        request.setFileInput(file);
        request.setMerge(true);
        request.setSplitMode("BOOKLET_SCAN");

        setupFactory();

        var response = controller.splitPdf(request);

        assertThat(pageLabels(readResource(response.getBody()))).containsExactly(1, 2, 3, 4, 5, 6);
    }

    @Test
    @DisplayName("Should split rotated booklet spreads using the displayed page geometry")
    void shouldUseDisplayedGeometryForRotatedBookletScan() throws Exception {
        byte[] pdfBytes;
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage(new PDRectangle(842f, 595f));
            page.setRotation(90);
            doc.addPage(page);
            try (PDPageContentStream contentStream = new PDPageContentStream(doc, page)) {
                fillRect(contentStream, 0, 0, 842, 297.5f, 2);
                fillRect(contentStream, 0, 297.5f, 842, 297.5f, 1);
                fillRect(contentStream, 0, 0, 40, 40, 3);
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            doc.save(out);
            pdfBytes = out.toByteArray();
        }
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SplitPdfBySectionsRequest request = new SplitPdfBySectionsRequest();
        request.setFileInput(file);
        request.setMerge(true);
        request.setSplitMode("BOOKLET_SCAN");

        setupFactory();

        byte[] result = readResource(controller.splitPdf(request).getBody());

        try (PDDocument out = Loader.loadPDF(result)) {
            assertThat(out.getNumberOfPages()).isEqualTo(2);
            for (int i = 0; i < out.getNumberOfPages(); i++) {
                PDPage page = out.getPage(i);
                assertThat(Math.abs(page.getMediaBox().getWidth() - 297.5f)).isLessThan(0.01f);
                assertThat(Math.abs(page.getMediaBox().getHeight() - 842f)).isLessThan(0.01f);
            }
            PDFRenderer renderer = new PDFRenderer(out);
            BufferedImage rightHalf = renderer.renderImageWithDPI(0, 72);
            BufferedImage leftHalf = renderer.renderImageWithDPI(1, 72);
            assertThat(labelAt(rightHalf, 0.5f, 0.5f)).isEqualTo(1);
            assertThat(labelAt(leftHalf, 0.5f, 0.5f)).isEqualTo(2);
            assertThat(labelAt(leftHalf, 0.02f, 0.02f)).isEqualTo(3);
            assertThat(labelAt(rightHalf, 0.02f, 0.9f)).isEqualTo(1);
            assertThat(labelAt(leftHalf, 0.98f, 0.9f)).isEqualTo(2);
        }
    }

    @Test
    @DisplayName("Should cut only the visible CropBox when splitting booklet spreads")
    void shouldUseVisibleCropBoxForBookletScan() throws Exception {
        byte[] pdfBytes;
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage(new PDRectangle(842f, 595f));
            page.setCropBox(new PDRectangle(71f, 0f, 700f, 595f));
            doc.addPage(page);
            try (PDPageContentStream contentStream = new PDPageContentStream(doc, page)) {
                fillRect(contentStream, 0, 0, 71, 595, 9);
                fillRect(contentStream, 71, 0, 350, 595, 2);
                fillRect(contentStream, 421, 0, 350, 595, 1);
                fillRect(contentStream, 771, 0, 71, 595, 9);
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            doc.save(out);
            pdfBytes = out.toByteArray();
        }
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SplitPdfBySectionsRequest request = new SplitPdfBySectionsRequest();
        request.setFileInput(file);
        request.setMerge(true);
        request.setSplitMode("BOOKLET_SCAN");

        setupFactory();

        byte[] result = readResource(controller.splitPdf(request).getBody());

        try (PDDocument out = Loader.loadPDF(result)) {
            assertThat(out.getNumberOfPages()).isEqualTo(2);
            for (int i = 0; i < out.getNumberOfPages(); i++) {
                PDPage page = out.getPage(i);
                assertThat(Math.abs(page.getMediaBox().getWidth() - 350f)).isLessThan(0.01f);
                assertThat(Math.abs(page.getMediaBox().getHeight() - 595f)).isLessThan(0.01f);
            }
            PDFRenderer renderer = new PDFRenderer(out);
            BufferedImage rightHalf = renderer.renderImageWithDPI(0, 72);
            BufferedImage leftHalf = renderer.renderImageWithDPI(1, 72);
            assertThat(labelAt(rightHalf, 0.5f, 0.5f)).isEqualTo(1);
            assertThat(labelAt(leftHalf, 0.5f, 0.5f)).isEqualTo(2);
            assertThat(labelAt(rightHalf, 0.03f, 0.5f)).isEqualTo(1);
            assertThat(labelAt(rightHalf, 0.97f, 0.5f)).isEqualTo(1);
            assertThat(labelAt(leftHalf, 0.03f, 0.5f)).isEqualTo(2);
            assertThat(labelAt(leftHalf, 0.97f, 0.5f)).isEqualTo(2);
        }
    }

    @Test
    @DisplayName("Should map booklet scan spreads to alternating halves in reading order")
    void shouldMapBookletScanSlots() {
        assertThat(controller.getBookletScanSlots(4))
                .containsExactly(
                        new SplitPdfBySectionsController.BookletSlot(0, 1),
                        new SplitPdfBySectionsController.BookletSlot(1, 0),
                        new SplitPdfBySectionsController.BookletSlot(2, 1),
                        new SplitPdfBySectionsController.BookletSlot(3, 0),
                        new SplitPdfBySectionsController.BookletSlot(3, 1),
                        new SplitPdfBySectionsController.BookletSlot(2, 0),
                        new SplitPdfBySectionsController.BookletSlot(1, 1),
                        new SplitPdfBySectionsController.BookletSlot(0, 0));
    }

    @Test
    @DisplayName("Should split all pages into halves with merge")
    void shouldSplitAllPagesHalvesMerged() throws Exception {
        byte[] pdfBytes = createPdf(2);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SplitPdfBySectionsRequest request = new SplitPdfBySectionsRequest();
        request.setFileInput(file);
        request.setHorizontalDivisions(1); // 2 columns
        request.setVerticalDivisions(0); // 1 row
        request.setMerge(true);
        request.setPageNumbers("all");

        setupFactory();

        var response = controller.splitPdf(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).isNotNull();
    }

    @Test
    @DisplayName("Should split all pages into quarters without merge")
    void shouldSplitAllPagesQuartersNoMerge() throws Exception {
        byte[] pdfBytes = createPdf(1);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SplitPdfBySectionsRequest request = new SplitPdfBySectionsRequest();
        request.setFileInput(file);
        request.setHorizontalDivisions(1); // 2 columns
        request.setVerticalDivisions(1); // 2 rows
        request.setMerge(false);
        request.setPageNumbers("all");

        setupFactory();

        var response = controller.splitPdf(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    @DisplayName("Should split with SPLIT_ALL mode")
    void shouldSplitAllMode() throws Exception {
        byte[] pdfBytes = createPdf(2);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SplitPdfBySectionsRequest request = new SplitPdfBySectionsRequest();
        request.setFileInput(file);
        request.setHorizontalDivisions(0);
        request.setVerticalDivisions(1);
        request.setMerge(true);
        request.setSplitMode("SPLIT_ALL");

        setupFactory();

        var response = controller.splitPdf(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    @DisplayName("Should split with SPLIT_ALL_EXCEPT_FIRST mode")
    void shouldSplitExceptFirst() throws Exception {
        byte[] pdfBytes = createPdf(3);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SplitPdfBySectionsRequest request = new SplitPdfBySectionsRequest();
        request.setFileInput(file);
        request.setHorizontalDivisions(1);
        request.setVerticalDivisions(0);
        request.setMerge(true);
        request.setSplitMode("SPLIT_ALL_EXCEPT_FIRST");

        setupFactory();

        var response = controller.splitPdf(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    @DisplayName("Should split with SPLIT_ALL_EXCEPT_LAST mode")
    void shouldSplitExceptLast() throws Exception {
        byte[] pdfBytes = createPdf(3);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SplitPdfBySectionsRequest request = new SplitPdfBySectionsRequest();
        request.setFileInput(file);
        request.setHorizontalDivisions(1);
        request.setVerticalDivisions(0);
        request.setMerge(true);
        request.setSplitMode("SPLIT_ALL_EXCEPT_LAST");

        setupFactory();

        var response = controller.splitPdf(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    @DisplayName("Should split with SPLIT_ALL_EXCEPT_FIRST_AND_LAST mode")
    void shouldSplitExceptFirstAndLast() throws Exception {
        byte[] pdfBytes = createPdf(4);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SplitPdfBySectionsRequest request = new SplitPdfBySectionsRequest();
        request.setFileInput(file);
        request.setHorizontalDivisions(1);
        request.setVerticalDivisions(0);
        request.setMerge(true);
        request.setSplitMode("SPLIT_ALL_EXCEPT_FIRST_AND_LAST");

        setupFactory();

        var response = controller.splitPdf(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    @DisplayName("Should split custom pages without merge")
    void shouldSplitCustomPagesNoMerge() throws Exception {
        byte[] pdfBytes = createPdf(3);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SplitPdfBySectionsRequest request = new SplitPdfBySectionsRequest();
        request.setFileInput(file);
        request.setHorizontalDivisions(0);
        request.setVerticalDivisions(1);
        request.setMerge(false);
        request.setSplitMode("CUSTOM");
        request.setPageNumbers("1,3");

        setupFactory();

        var response = controller.splitPdf(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    @DisplayName("Should throw for CUSTOM mode with no page numbers")
    void shouldThrowForCustomModeNoPages() throws Exception {
        byte[] pdfBytes = createPdf(2);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SplitPdfBySectionsRequest request = new SplitPdfBySectionsRequest();
        request.setFileInput(file);
        request.setHorizontalDivisions(1);
        request.setVerticalDivisions(0);
        request.setMerge(false);
        request.setSplitMode("CUSTOM");
        request.setPageNumbers("");

        setupFactory();

        assertThrows(Exception.class, () -> controller.splitPdf(request));
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    @DisplayName("Should reject divisions that would produce more than 100000 pages")
    void shouldRejectTooManyOutputPages(boolean merge) throws Exception {
        // 39 pages x 51 x 51 sections = 101,439
        byte[] pdfBytes = createPdf(39);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SplitPdfBySectionsRequest request = new SplitPdfBySectionsRequest();
        request.setFileInput(file);
        request.setHorizontalDivisions(50);
        request.setVerticalDivisions(50);
        request.setMerge(merge);
        request.setPageNumbers("all");

        setupFactory();

        IllegalArgumentException e =
                assertThrows(IllegalArgumentException.class, () -> controller.splitPdf(request));
        assertThat(e.getMessage()).contains("100000");
        verify(pdfDocumentFactory, never()).createNewDocument();
        verify(pdfDocumentFactory, never())
                .createNewDocumentBasedOnOldDocument(any(PDDocument.class));
    }

    @Test
    @DisplayName("Should handle single page PDF with merge")
    void shouldHandleSinglePageMerge() throws Exception {
        byte[] pdfBytes = createPdf(1);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SplitPdfBySectionsRequest request = new SplitPdfBySectionsRequest();
        request.setFileInput(file);
        request.setHorizontalDivisions(2); // 3 columns
        request.setVerticalDivisions(2); // 3 rows = 9 sections
        request.setMerge(true);

        setupFactory();

        var response = controller.splitPdf(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    @DisplayName("Should split into thirds vertically")
    void shouldSplitThirdsVertically() throws Exception {
        byte[] pdfBytes = createPdf(1);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SplitPdfBySectionsRequest request = new SplitPdfBySectionsRequest();
        request.setFileInput(file);
        request.setHorizontalDivisions(0); // 1 column
        request.setVerticalDivisions(2); // 3 rows
        request.setMerge(true);

        setupFactory();

        var response = controller.splitPdf(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    }
}
