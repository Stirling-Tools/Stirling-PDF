package stirling.software.SPDF.controller.api;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

import java.awt.Color;
import java.awt.geom.AffineTransform;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.graphics.image.LosslessFactory;
import org.apache.pdfbox.pdmodel.graphics.optionalcontent.PDOptionalContentGroup;
import org.apache.pdfbox.pdmodel.graphics.optionalcontent.PDOptionalContentProperties;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationRubberStamp;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAppearanceDictionary;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAppearanceStream;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.multipart.MultipartFile;

import stirling.software.SPDF.model.api.general.ScalePagesRequest;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

@ExtendWith(MockitoExtension.class)
class ScalePagesControllerTest {
    private static ResponseEntity<Resource> streamingOk(byte[] bytes) {
        return ResponseEntity.ok(new ByteArrayResource(bytes));
    }

    private static byte[] drainBody(ResponseEntity<Resource> response) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (InputStream __in = response.getBody().getInputStream()) {
            __in.transferTo(baos);
        }
        return baos.toByteArray();
    }

    @TempDir Path tempDir;
    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @Mock private TempFileManager tempFileManager;
    @InjectMocks private ScalePagesController controller;

    @BeforeEach
    void setUp() throws Exception {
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
    }

    private byte[] createRealPdf(PDRectangle pageSize, int numPages) throws IOException {
        try (PDDocument doc = new PDDocument()) {
            for (int i = 0; i < numPages; i++) {
                doc.addPage(new PDPage(pageSize));
            }
            Path pdfPath = tempDir.resolve("input.pdf");
            doc.save(pdfPath.toFile());
            return Files.readAllBytes(pdfPath);
        }
    }

    private void setupFactory() throws IOException {
        when(pdfDocumentFactory.load(any(MultipartFile.class)))
                .thenAnswer(
                        inv -> {
                            byte[] bytes = ((MultipartFile) inv.getArgument(0)).getBytes();
                            return Loader.loadPDF(bytes);
                        });
        when(pdfDocumentFactory.createNewDocumentBasedOnOldDocument(any(PDDocument.class)))
                .thenAnswer(inv -> new PDDocument());
    }

    @Test
    void testScalePages_A4ToA3() throws Exception {
        byte[] pdfBytes = createRealPdf(PDRectangle.A4, 1);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        ScalePagesRequest request = new ScalePagesRequest();
        request.setFileInput(file);
        request.setPageSize("A3");
        request.setScaleFactor(1.0f);

        setupFactory();

        ResponseEntity<Resource> response = controller.scalePages(request);

        assertNotNull(response);
        assertEquals(200, response.getStatusCode().value());
        assertNotNull(response.getBody());
        assertTrue(drainBody(response).length > 0);
    }

    @Test
    void testScalePages_KeepSize() throws Exception {
        byte[] pdfBytes = createRealPdf(PDRectangle.A4, 2);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        ScalePagesRequest request = new ScalePagesRequest();
        request.setFileInput(file);
        request.setPageSize("KEEP");
        request.setScaleFactor(1.0f);

        setupFactory();

        ResponseEntity<Resource> response = controller.scalePages(request);

        assertNotNull(response);
        assertEquals(200, response.getStatusCode().value());
    }

    @Test
    void testScalePages_WithScaleFactor() throws Exception {
        byte[] pdfBytes = createRealPdf(PDRectangle.A4, 1);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        ScalePagesRequest request = new ScalePagesRequest();
        request.setFileInput(file);
        request.setPageSize("A4");
        request.setScaleFactor(0.5f);

        setupFactory();

        ResponseEntity<Resource> response = controller.scalePages(request);

        assertNotNull(response);
        assertEquals(200, response.getStatusCode().value());
    }

    @Test
    void testScalePages_Letter() throws Exception {
        byte[] pdfBytes = createRealPdf(PDRectangle.A4, 1);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        ScalePagesRequest request = new ScalePagesRequest();
        request.setFileInput(file);
        request.setPageSize("LETTER");
        request.setScaleFactor(1.0f);

        setupFactory();

        ResponseEntity<Resource> response = controller.scalePages(request);

        assertNotNull(response);
        assertEquals(200, response.getStatusCode().value());
    }

    @Test
    void testScalePages_Legal() throws Exception {
        byte[] pdfBytes = createRealPdf(PDRectangle.A4, 1);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        ScalePagesRequest request = new ScalePagesRequest();
        request.setFileInput(file);
        request.setPageSize("LEGAL");
        request.setScaleFactor(1.0f);

        setupFactory();

        ResponseEntity<Resource> response = controller.scalePages(request);

        assertNotNull(response);
        assertEquals(200, response.getStatusCode().value());
    }

    @Test
    void testScalePages_InvalidPageSize() throws Exception {
        byte[] pdfBytes = createRealPdf(PDRectangle.A4, 1);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        ScalePagesRequest request = new ScalePagesRequest();
        request.setFileInput(file);
        request.setPageSize("INVALID_SIZE");
        request.setScaleFactor(1.0f);

        setupFactory();

        assertThrows(IllegalArgumentException.class, () -> controller.scalePages(request));
    }

    @Test
    void testScalePages_MultiplePages() throws Exception {
        byte[] pdfBytes = createRealPdf(PDRectangle.A4, 5);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        ScalePagesRequest request = new ScalePagesRequest();
        request.setFileInput(file);
        request.setPageSize("A5");
        request.setScaleFactor(1.0f);

        setupFactory();

        ResponseEntity<Resource> response = controller.scalePages(request);

        assertNotNull(response);
        assertEquals(200, response.getStatusCode().value());
    }

    @Test
    void testScalePages_LandscapeSize() throws Exception {
        byte[] pdfBytes = createRealPdf(PDRectangle.A4, 1);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        ScalePagesRequest request = new ScalePagesRequest();
        request.setFileInput(file);
        request.setPageSize("A4");
        request.setOrientation("LANDSCAPE");
        request.setScaleFactor(1.0f);

        setupFactory();

        ResponseEntity<Resource> response = controller.scalePages(request);

        assertNotNull(response);
        assertEquals(200, response.getStatusCode().value());
    }

    @Test
    void testScalePages_KeepWithEmptyDoc() throws Exception {
        // Create a PDF then load it, but mock factory to return empty doc for KEEP check
        byte[] pdfBytes = createRealPdf(PDRectangle.A4, 1);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        ScalePagesRequest request = new ScalePagesRequest();
        request.setFileInput(file);
        request.setPageSize("KEEP");
        request.setScaleFactor(1.0f);

        // Return an empty document to trigger the KEEP exception
        when(pdfDocumentFactory.load(any(MultipartFile.class))).thenReturn(new PDDocument());
        when(pdfDocumentFactory.createNewDocumentBasedOnOldDocument(any(PDDocument.class)))
                .thenAnswer(inv -> new PDDocument());

        assertThrows(IllegalArgumentException.class, () -> controller.scalePages(request));
    }

    @Test
    void testScalePages_OmittedPageSizeKeepsPageSize() throws Exception {
        byte[] pdfBytes = createRealPdf(PDRectangle.LETTER, 2);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        ScalePagesRequest request = new ScalePagesRequest();
        request.setFileInput(file);
        request.setScaleFactor(0.8f);

        setupFactory();

        ResponseEntity<Resource> response = controller.scalePages(request);

        assertEquals(200, response.getStatusCode().value());
        try (PDDocument out = org.apache.pdfbox.Loader.loadPDF(drainBody(response))) {
            assertEquals(2, out.getNumberOfPages());
            PDRectangle box = out.getPage(0).getMediaBox();
            assertEquals(PDRectangle.LETTER.getWidth(), box.getWidth(), 0.01f);
            assertEquals(PDRectangle.LETTER.getHeight(), box.getHeight(), 0.01f);
        }
    }

    @Test
    void testScalePages_KeepKeepsEachPagesOwnSize() throws Exception {
        byte[] pdfBytes;
        try (PDDocument doc = new PDDocument()) {
            doc.addPage(new PDPage(PDRectangle.A4));
            doc.addPage(new PDPage(PDRectangle.LETTER));
            Path pdfPath = tempDir.resolve("mixed.pdf");
            doc.save(pdfPath.toFile());
            pdfBytes = Files.readAllBytes(pdfPath);
        }
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "mixed.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        ScalePagesRequest request = new ScalePagesRequest();
        request.setFileInput(file);
        request.setPageSize("KEEP");
        request.setScaleFactor(0.5f);

        setupFactory();

        ResponseEntity<Resource> response = controller.scalePages(request);

        assertEquals(200, response.getStatusCode().value());
        try (PDDocument out = org.apache.pdfbox.Loader.loadPDF(drainBody(response))) {
            assertEquals(2, out.getNumberOfPages());
            PDRectangle first = out.getPage(0).getMediaBox();
            assertEquals(PDRectangle.A4.getWidth(), first.getWidth(), 0.01f);
            assertEquals(PDRectangle.A4.getHeight(), first.getHeight(), 0.01f);
            PDRectangle second = out.getPage(1).getMediaBox();
            assertEquals(PDRectangle.LETTER.getWidth(), second.getWidth(), 0.01f);
            assertEquals(PDRectangle.LETTER.getHeight(), second.getHeight(), 0.01f);
        }
    }

    @Test
    void testScalePages_BlankPageSizeKeepsPageSize() throws Exception {
        byte[] pdfBytes = createRealPdf(PDRectangle.A5, 1);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        ScalePagesRequest request = new ScalePagesRequest();
        request.setFileInput(file);
        request.setPageSize("");

        setupFactory();

        ResponseEntity<Resource> response = controller.scalePages(request);

        assertEquals(200, response.getStatusCode().value());
        try (PDDocument out = org.apache.pdfbox.Loader.loadPDF(drainBody(response))) {
            assertEquals(PDRectangle.A5.getWidth(), out.getPage(0).getMediaBox().getWidth(), 0.01f);
        }
    }

    @Test
    void testScalePages_A0Size() throws Exception {
        byte[] pdfBytes = createRealPdf(PDRectangle.A4, 1);
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        ScalePagesRequest request = new ScalePagesRequest();
        request.setFileInput(file);
        request.setPageSize("A0");
        request.setScaleFactor(1.0f);

        setupFactory();

        ResponseEntity<Resource> response = controller.scalePages(request);

        assertNotNull(response);
        assertEquals(200, response.getStatusCode().value());
    }

    @Test
    void normalizesMixedSizePagesToA5WithoutClipping() throws Exception {
        setupFactory();
        try (PDDocument out =
                org.apache.pdfbox.Loader.loadPDF(
                        scalePdf(createCornerMarkedPdf(), "A5", "PORTRAIT", 1f))) {
            assertEquals(6, out.getNumberOfPages());
            float[] displayAspects = {
                595f / 842f, 400f / 800f, 500f / 350f, 400f / 300f, 400f / 300f, 300f / 400f
            };
            PDFRenderer renderer = new PDFRenderer(out);
            for (int page = 0; page < out.getNumberOfPages(); page++) {
                PDRectangle box = out.getPage(page).getMediaBox();
                assertEquals(PDRectangle.A5.getWidth(), box.getWidth(), 0.01f);
                assertEquals(PDRectangle.A5.getHeight(), box.getHeight(), 0.01f);
                BufferedImage image = renderer.renderImage(page, 2f);
                assertCornerMarkersVisible(image, page);
                assertContentAspect(image, displayAspects[page], page);
            }
        }
    }

    @Test
    void fitsEveryNamedSizeInBothOrientationsWithoutClipping() throws Exception {
        setupFactory();
        byte[] input = createCornerMarkedPdf();
        for (String size : List.of("A0", "A1", "A2", "A3", "A4", "A5", "A6", "LETTER", "LEGAL")) {
            for (String orientation : List.of("PORTRAIT", "LANDSCAPE")) {
                PDRectangle expected = namedSize(size);
                if ("LANDSCAPE".equals(orientation)) {
                    expected = new PDRectangle(expected.getHeight(), expected.getWidth());
                }
                String label = size + "/" + orientation;
                try (PDDocument out =
                        org.apache.pdfbox.Loader.loadPDF(scalePdf(input, size, orientation, 1f))) {
                    assertEquals(6, out.getNumberOfPages(), label);
                    PDFRenderer renderer = new PDFRenderer(out);
                    float[] displayAspects = {
                        595f / 842f, 400f / 800f, 500f / 350f, 400f / 300f, 400f / 300f, 300f / 400f
                    };
                    for (int page = 0; page < out.getNumberOfPages(); page++) {
                        PDRectangle box = out.getPage(page).getMediaBox();
                        assertEquals(expected.getWidth(), box.getWidth(), 0.01f, label);
                        assertEquals(expected.getHeight(), box.getHeight(), 0.01f, label);
                        assertEquals(0, out.getPage(page).getRotation(), label);
                        BufferedImage image = renderer.renderImage(page, 1.5f);
                        assertCornerMarkersVisible(image, label + " page " + page);
                        assertContentAspect(image, displayAspects[page], label + " page " + page);
                    }
                }
            }
        }
    }

    private PDRectangle namedSize(String size) {
        return switch (size) {
            case "A0" -> PDRectangle.A0;
            case "A1" -> PDRectangle.A1;
            case "A2" -> PDRectangle.A2;
            case "A3" -> PDRectangle.A3;
            case "A4" -> PDRectangle.A4;
            case "A5" -> PDRectangle.A5;
            case "A6" -> PDRectangle.A6;
            case "LETTER" -> PDRectangle.LETTER;
            case "LEGAL" -> PDRectangle.LEGAL;
            default -> throw new IllegalArgumentException("unknown size " + size);
        };
    }

    @Test
    void normalizesBundledMixedScanFixtureToA5() throws Exception {
        setupFactory();
        byte[] pdf;
        try (InputStream input =
                getClass().getResourceAsStream("/scale-pages/mixed-size-book-scan.pdf")) {
            assertNotNull(input, "mixed-size scan fixture is missing");
            pdf = input.readAllBytes();
        }

        try (PDDocument out =
                org.apache.pdfbox.Loader.loadPDF(scalePdf(pdf, "A5", "PORTRAIT", 1f))) {
            assertEquals(7, out.getNumberOfPages());
            PDFRenderer renderer = new PDFRenderer(out);
            for (int page = 0; page < out.getNumberOfPages(); page++) {
                PDRectangle box = out.getPage(page).getMediaBox();
                assertEquals(PDRectangle.A5.getWidth(), box.getWidth(), 0.01f);
                assertEquals(PDRectangle.A5.getHeight(), box.getHeight(), 0.01f);
                assertTrue(
                        hasContent(renderer.renderImage(page, 1f)),
                        "page " + page + " rendered blank");
            }
        }
    }

    @Test
    void keepPreservesDisplayedScanPageSizes() throws Exception {
        setupFactory();
        byte[] pdf;
        try (InputStream input =
                getClass().getResourceAsStream("/scale-pages/mixed-size-book-scan.pdf")) {
            assertNotNull(input);
            pdf = input.readAllBytes();
        }

        try (PDDocument source = org.apache.pdfbox.Loader.loadPDF(pdf);
                PDDocument out =
                        org.apache.pdfbox.Loader.loadPDF(scalePdf(pdf, "KEEP", "PORTRAIT", 1f))) {
            assertEquals(source.getNumberOfPages(), out.getNumberOfPages());
            for (int page = 0; page < source.getNumberOfPages(); page++) {
                PDRectangle viewBox = source.getPage(page).getCropBox();
                int rotation = ((source.getPage(page).getRotation() % 360) + 360) % 360;
                boolean sideways = rotation == 90 || rotation == 270;
                float expectedWidth = sideways ? viewBox.getHeight() : viewBox.getWidth();
                float expectedHeight = sideways ? viewBox.getWidth() : viewBox.getHeight();
                PDRectangle kept = out.getPage(page).getMediaBox();
                assertEquals(expectedWidth, kept.getWidth(), 0.01f, "page " + page);
                assertEquals(expectedHeight, kept.getHeight(), 0.01f, "page " + page);
            }
        }
    }

    private boolean hasContent(BufferedImage image) {
        for (int y = 0; y < image.getHeight(); y += 4) {
            for (int x = 0; x < image.getWidth(); x += 4) {
                if (image.getRGB(x, y) != Color.WHITE.getRGB()) return true;
            }
        }
        return false;
    }

    @Test
    void fitsToCropBoxAndIgnoresContentOutsideIt() throws Exception {
        setupFactory();
        byte[] pdf;
        try (PDDocument document = new PDDocument()) {
            PDPage page = new PDPage(new PDRectangle(500, 700));
            page.setCropBox(new PDRectangle(50, 50, 300, 500));
            document.addPage(page);
            try (PDPageContentStream content = new PDPageContentStream(document, page)) {
                content.setNonStrokingColor(Color.GREEN);
                for (float[] corner :
                        new float[][] {
                            {50, 50}, {350 - 24, 50}, {50, 550 - 24}, {350 - 24, 550 - 24}
                        }) {
                    content.addRect(corner[0], corner[1], 24, 24);
                    content.fill();
                }
                content.setNonStrokingColor(Color.RED);
                content.addRect(0, 0, 24, 24);
                content.fill();
            }
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            document.save(output);
            pdf = output.toByteArray();
        }

        try (PDDocument out =
                org.apache.pdfbox.Loader.loadPDF(scalePdf(pdf, "A5", "PORTRAIT", 1f))) {
            BufferedImage image = new PDFRenderer(out).renderImage(0, 2f);
            assertCornerMarkersVisible(image, 0);
            assertContentAspect(image, 300f / 500f, 0);
            for (int y = 0; y < image.getHeight(); y++) {
                for (int x = 0; x < image.getWidth(); x++) {
                    assertFalse(
                            isRed(image.getRGB(x, y)),
                            "content outside the crop box should not render");
                }
            }
        }
    }

    private byte[] createCornerMarkedPdf() throws IOException {
        try (PDDocument document = new PDDocument()) {
            addCornerMarkedPage(document, new PDRectangle(595, 842), 0);
            addCornerMarkedPage(document, new PDRectangle(400, 800), 0);
            addCornerMarkedPage(document, new PDRectangle(500, 350), 0);
            addCornerMarkedPage(document, new PDRectangle(300, 400), 90);
            addCornerMarkedPage(document, new PDRectangle(300, 400), 270);
            addCornerMarkedPage(document, new PDRectangle(300, 400), 180);
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            document.save(output);
            return output.toByteArray();
        }
    }

    private void addCornerMarkedPage(PDDocument document, PDRectangle size, int rotation)
            throws IOException {
        PDPage page = new PDPage(size);
        page.setRotation(rotation);
        document.addPage(page);
        float marker = 24;
        try (PDPageContentStream content = new PDPageContentStream(document, page)) {
            content.setNonStrokingColor(Color.GREEN);
            for (float[] corner :
                    new float[][] {
                        {0, 0},
                        {size.getWidth() - marker, 0},
                        {0, size.getHeight() - marker},
                        {size.getWidth() - marker, size.getHeight() - marker}
                    }) {
                content.addRect(corner[0], corner[1], marker, marker);
                content.fill();
            }
        }
    }

    private void assertCornerMarkersVisible(BufferedImage image, int page) {
        assertCornerMarkersVisible(image, "page " + page);
    }

    private void assertCornerMarkersVisible(BufferedImage image, String label) {
        boolean[] quadrants = new boolean[4];
        for (int y = 0; y < image.getHeight(); y++) {
            for (int x = 0; x < image.getWidth(); x++) {
                if (!isGreen(image.getRGB(x, y))) continue;
                quadrants[
                                (y < image.getHeight() / 2 ? 0 : 2)
                                        + (x < image.getWidth() / 2 ? 0 : 1)] =
                        true;
            }
        }
        assertArrayEquals(new boolean[] {true, true, true, true}, quadrants, label + " is clipped");
    }

    private void assertContentAspect(BufferedImage image, float expectedAspect, int page) {
        assertContentAspect(image, expectedAspect, "page " + page);
    }

    private void assertContentAspect(BufferedImage image, float expectedAspect, String label) {
        int minX = image.getWidth();
        int maxX = -1;
        int minY = image.getHeight();
        int maxY = -1;
        for (int y = 0; y < image.getHeight(); y++) {
            for (int x = 0; x < image.getWidth(); x++) {
                if (!isGreen(image.getRGB(x, y))) continue;
                minX = Math.min(minX, x);
                maxX = Math.max(maxX, x);
                minY = Math.min(minY, y);
                maxY = Math.max(maxY, y);
            }
        }
        assertTrue(maxX >= 0, label + " has no content");
        float actualAspect = (maxX - minX + 1f) / (maxY - minY + 1f);
        assertEquals(expectedAspect, actualAspect, 0.02f, label + " is stretched");
    }

    private boolean isGreen(int rgb) {
        return ((rgb >> 16) & 0xff) < 80 && ((rgb >> 8) & 0xff) > 160 && (rgb & 0xff) < 80;
    }

    private boolean isRed(int rgb) {
        return ((rgb >> 16) & 0xff) > 160 && ((rgb >> 8) & 0xff) < 80 && (rgb & 0xff) < 80;
    }

    @ParameterizedTest
    @CsvSource({
        "in, 8.5, 11, 612, 792",
        "mm, 210, 297, 595.28, 841.89",
        "cm, 20, 10, 566.93, 283.46",
        "mm, 5080, 1.06, 14400, 3.00"
    })
    void testScalePages_CustomSize(
            String unit, float width, float height, float expectedWidth, float expectedHeight)
            throws Exception {
        setupFactory();
        ScalePagesRequest request = customSizeRequest(unit, width, height);
        request.setOrientation("LANDSCAPE");

        try (PDDocument output = Loader.loadPDF(drainBody(controller.scalePages(request)))) {
            PDRectangle mediaBox = output.getPage(0).getMediaBox();
            assertEquals(expectedWidth, mediaBox.getWidth(), 0.01);
            assertEquals(expectedHeight, mediaBox.getHeight(), 0.01);
        }
    }

    @ParameterizedTest
    @CsvSource(
            value = {
                "mm, , 100",
                "mm, 0, 100",
                "mm, -5, 100",
                "mm, 1, 100",
                "in, 201, 10",
                "mm, NaN, 100",
                "in, Infinity, 10",
                "ft, 1, 1"
            },
            nullValues = "")
    void testScalePages_CustomSizeRejectsInvalidInput(String unit, Float width, Float height)
            throws Exception {
        setupFactory();
        ScalePagesRequest request = customSizeRequest(unit, width, height);

        assertThrows(IllegalArgumentException.class, () -> controller.scalePages(request));
    }

    @Test
    void testScalePages_PresetSizeIgnoresCustomFields() throws Exception {
        setupFactory();
        ScalePagesRequest request = customSizeRequest("ft", -5f, null);
        request.setPageSize("LETTER");

        try (PDDocument output = Loader.loadPDF(drainBody(controller.scalePages(request)))) {
            PDRectangle mediaBox = output.getPage(0).getMediaBox();
            assertEquals(PDRectangle.LETTER.getWidth(), mediaBox.getWidth(), 0.01);
            assertEquals(PDRectangle.LETTER.getHeight(), mediaBox.getHeight(), 0.01);
        }
    }

    private ScalePagesRequest customSizeRequest(String unit, Float width, Float height)
            throws IOException {
        ScalePagesRequest request = new ScalePagesRequest();
        request.setFileInput(
                new MockMultipartFile(
                        "fileInput",
                        "test.pdf",
                        MediaType.APPLICATION_PDF_VALUE,
                        createRealPdf(PDRectangle.A4, 1)));
        request.setPageSize("CUSTOM");
        request.setCustomUnit(unit);
        request.setCustomWidth(width);
        request.setCustomHeight(height);
        request.setScaleFactor(1.0f);
        return request;
    }

    @ParameterizedTest
    @CsvSource({
        "0, false, KEEP, PORTRAIT, 1",
        "0, false, A4, PORTRAIT, 0.5",
        "0, true, A4, LANDSCAPE, 1.2",
        "90, true, A4, PORTRAIT, 1",
        "180, true, KEEP, PORTRAIT, 0.75",
        "270, true, A5, LANDSCAPE, 1"
    })
    void preservesSignatureAppearances(
            int rotation, boolean cropped, String size, String orientation, float scale)
            throws Exception {
        setupFactory();
        byte[] stamped = createSignaturePdf(true, rotation, cropped);
        byte[] embedded = createSignaturePdf(false, rotation, cropped);
        try (PDDocument actual = Loader.loadPDF(scalePdf(stamped, size, orientation, scale));
                PDDocument expected =
                        Loader.loadPDF(scalePdf(embedded, size, orientation, scale))) {
            assertEquals(2, actual.getNumberOfPages());
            assertTrue(
                    new PDFTextStripper()
                            .getText(actual)
                            .replaceAll("\\s+", "")
                            .contains("Searchabletext"));
            PDFRenderer actualRenderer = new PDFRenderer(actual);
            PDFRenderer expectedRenderer = new PDFRenderer(expected);
            for (int page = 0; page < actual.getNumberOfPages(); page++) {
                BufferedImage actualImage = actualRenderer.renderImage(page);
                BufferedImage expectedImage = expectedRenderer.renderImage(page);
                assertEquals(expectedImage.getWidth(), actualImage.getWidth());
                assertEquals(expectedImage.getHeight(), actualImage.getHeight());
                int width = actualImage.getWidth();
                int height = actualImage.getHeight();
                for (int y = 0; y < height; y++) {
                    for (int x = 0; x < width; x++) {
                        if (actualImage.getRGB(x, y) == expectedImage.getRGB(x, y)) continue;
                        // Appearance clipping can round an image edge to the neighboring pixel.
                        assertTrue(
                                matchesNeighbor(actualImage, expectedImage.getRGB(x, y), x, y)
                                        && matchesNeighbor(
                                                expectedImage, actualImage.getRGB(x, y), x, y),
                                "Signature appearance differs on page "
                                        + page
                                        + " at "
                                        + x
                                        + ","
                                        + y);
                    }
                }
            }
        }
    }

    private boolean matchesNeighbor(BufferedImage image, int rgb, int x, int y) {
        for (int adjacentY = Math.max(0, y - 1);
                adjacentY <= Math.min(image.getHeight() - 1, y + 1);
                adjacentY++) {
            for (int adjacentX = Math.max(0, x - 1);
                    adjacentX <= Math.min(image.getWidth() - 1, x + 1);
                    adjacentX++) {
                if (image.getRGB(adjacentX, adjacentY) == rgb) return true;
            }
        }
        return false;
    }

    @ParameterizedTest
    @ValueSource(strings = {"hidden", "noView", "missingAppearance", "emptyBounds"})
    void skipsNonVisibleStampAppearances(String kind) throws Exception {
        setupFactory();
        try (PDDocument source = Loader.loadPDF(createSignaturePdf(true, 0, false))) {
            for (PDPage page : source.getPages()) {
                var stamp = page.getAnnotations().getFirst();
                switch (kind) {
                    case "hidden" -> stamp.setHidden(true);
                    case "noView" -> stamp.setNoView(true);
                    case "missingAppearance" -> stamp.setAppearance(null);
                    case "emptyBounds" ->
                            stamp.getNormalAppearanceStream().setBBox(new PDRectangle());
                    default -> fail("Unknown stamp case");
                }
            }
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            source.save(bytes);
            try (PDDocument output =
                    Loader.loadPDF(scalePdf(bytes.toByteArray(), "KEEP", "PORTRAIT", 1))) {
                BufferedImage rendered = new PDFRenderer(output).renderImage(0);
                assertEquals(Color.WHITE.getRGB(), rendered.getRGB(75, 275));
                assertTrue(new PDFTextStripper().getText(output).contains("Searchable text"));
            }
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void preservesSignatureLayerVisibility(boolean enabled) throws Exception {
        setupFactory();
        try (PDDocument source = Loader.loadPDF(createSignaturePdf(true, 0, false))) {
            PDOptionalContentGroup layer = new PDOptionalContentGroup("Signatures");
            PDOptionalContentProperties layers = new PDOptionalContentProperties();
            layers.addGroup(layer);
            layers.setGroupEnabled(layer, enabled);
            source.getDocumentCatalog().setOCProperties(layers);
            for (PDPage page : source.getPages()) {
                page.getAnnotations().getFirst().setOptionalContent(layer);
            }
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            source.save(bytes);
            try (PDDocument output =
                    Loader.loadPDF(scalePdf(bytes.toByteArray(), "KEEP", "PORTRAIT", 1))) {
                PDOptionalContentProperties outputLayers =
                        output.getDocumentCatalog().getOCProperties();
                assertNotNull(outputLayers);
                assertEquals(enabled, outputLayers.isGroupEnabled("Signatures"));
                for (boolean visible : new boolean[] {enabled, !enabled}) {
                    if (visible != enabled) {
                        outputLayers.setGroupEnabled("Signatures", visible);
                    }
                    PDFRenderer renderer = new PDFRenderer(output);
                    for (int page = 0; page < output.getNumberOfPages(); page++) {
                        BufferedImage rendered = renderer.renderImage(page);
                        assertEquals(
                                (visible ? Color.RED : Color.WHITE).getRGB(),
                                rendered.getRGB(75, 260));
                    }
                }
            }
        }
    }

    private byte[] scalePdf(byte[] bytes, String size, String orientation, float scale)
            throws Exception {
        ScalePagesRequest request = new ScalePagesRequest();
        request.setFileInput(
                new MockMultipartFile(
                        "fileInput", "signed.pdf", MediaType.APPLICATION_PDF_VALUE, bytes));
        request.setPageSize(size);
        request.setOrientation(orientation);
        request.setScaleFactor(scale);
        return drainBody(controller.scalePages(request));
    }

    private byte[] createSignaturePdf(boolean annotation, int rotation, boolean cropped)
            throws IOException {
        try (PDDocument document = new PDDocument()) {
            BufferedImage signature = new BufferedImage(2, 2, BufferedImage.TYPE_INT_ARGB);
            signature.setRGB(0, 0, Color.RED.getRGB());
            signature.setRGB(1, 0, Color.BLUE.getRGB());
            signature.setRGB(0, 1, Color.BLUE.getRGB());
            var image = LosslessFactory.createFromImage(document, signature);
            for (int index = 0; index < 2; index++) {
                PDPage page = new PDPage(new PDRectangle(300, 400));
                page.setRotation(rotation);
                if (cropped) page.setCropBox(new PDRectangle(20, 30, 260, 340));
                document.addPage(page);
                PDRectangle rect = new PDRectangle(50 + index * 20, 100, 100, 50);
                try (PDPageContentStream content = new PDPageContentStream(document, page)) {
                    content.beginText();
                    content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
                    content.newLineAtOffset(40, 300);
                    content.showText("Searchable text");
                    content.endText();
                    if (!annotation) {
                        content.drawImage(
                                image,
                                rect.getLowerLeftX(),
                                rect.getLowerLeftY(),
                                rect.getWidth(),
                                rect.getHeight());
                    }
                }
                if (annotation) {
                    PDAppearanceStream appearance = new PDAppearanceStream(document);
                    appearance.setResources(new PDResources());
                    appearance.setBBox(new PDRectangle(10, 20, 40, 20));
                    appearance.setMatrix(new AffineTransform(2, 0, 0, 3, 17, -11));
                    try (PDPageContentStream content =
                            new PDPageContentStream(document, appearance)) {
                        content.drawImage(image, 10, 20, 40, 20);
                    }
                    PDAppearanceDictionary appearances = new PDAppearanceDictionary();
                    appearances.setNormalAppearance(appearance);
                    PDAnnotationRubberStamp stamp = new PDAnnotationRubberStamp();
                    stamp.setRectangle(rect);
                    stamp.setPrinted(true);
                    stamp.setReadOnly(true);
                    stamp.setLocked(true);
                    stamp.setAppearance(appearances);
                    page.getAnnotations().add(stamp);
                }
            }
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            document.save(output);
            return output.toByteArray();
        }
    }
}
