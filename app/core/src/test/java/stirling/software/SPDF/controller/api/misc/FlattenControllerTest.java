package stirling.software.SPDF.controller.api.misc;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentCatalog;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;

import stirling.software.SPDF.model.api.misc.FlattenRequest;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

@ExtendWith(MockitoExtension.class)
class FlattenControllerTest {
    private static ResponseEntity<Resource> streamingOk(byte[] bytes) {
        return ResponseEntity.ok(new ByteArrayResource(bytes));
    }

    private static byte[] drainBody(ResponseEntity<Resource> response) throws java.io.IOException {
        java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
        try (java.io.InputStream __in = response.getBody().getInputStream()) {
            __in.transferTo(baos);
        }
        return baos.toByteArray();
    }

    @TempDir Path tempDir;
    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @Mock private TempFileManager tempFileManager;
    @InjectMocks private FlattenController controller;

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

    private MockMultipartFile createPdf() throws IOException {
        Path path = tempDir.resolve("test.pdf");
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage(PDRectangle.LETTER);
            doc.addPage(page);
            try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
                cs.beginText();
                cs.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
                cs.newLineAtOffset(50, 700);
                cs.showText("Test content");
                cs.endText();
            }
            doc.save(path.toFile());
        }
        return new MockMultipartFile(
                "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, Files.readAllBytes(path));
    }

    private void assertFlattenedGeometry(
            PDRectangle mediaBox,
            PDRectangle cropBox,
            int rotation,
            float expectedWidth,
            float expectedHeight)
            throws Exception {
        byte[] sourceBytes;
        try (PDDocument source = new PDDocument()) {
            PDPage page = new PDPage(mediaBox);
            if (cropBox != null) {
                page.setCropBox(cropBox);
            }
            page.setRotation(rotation);
            source.addPage(page);
            try (PDPageContentStream graphics = new PDPageContentStream(source, page)) {
                graphics.setNonStrokingColor(Color.RED);
                graphics.addRect(50, 80, 40, 30);
                graphics.fill();
                graphics.setNonStrokingColor(Color.BLUE);
                graphics.addRect(100, 110, 30, 30);
                graphics.fill();
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            source.save(out);
            sourceBytes = out.toByteArray();
        }

        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput", "rotated.pdf", MediaType.APPLICATION_PDF_VALUE, sourceBytes);
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(false);
        request.setRenderDpi(72);

        PDDocument loaded = Loader.loadPDF(sourceBytes);
        when(pdfDocumentFactory.load(file)).thenReturn(loaded);
        when(pdfDocumentFactory.createNewDocumentBasedOnOldDocument(loaded))
                .thenReturn(new PDDocument());

        BufferedImage expectedImage;
        try (PDDocument original = Loader.loadPDF(sourceBytes)) {
            expectedImage = new PDFRenderer(original).renderImageWithDPI(0, 72, ImageType.RGB);
        }

        ResponseEntity<Resource> response = controller.flatten(request);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        try (PDDocument flattened = Loader.loadPDF(drainBody(response))) {
            PDPage page = flattened.getPage(0);
            assertThat(page.getMediaBox().getWidth()).isEqualTo(expectedWidth);
            assertThat(page.getMediaBox().getHeight()).isEqualTo(expectedHeight);
            assertThat(page.getRotation()).isZero();

            BufferedImage actualImage =
                    new PDFRenderer(flattened).renderImageWithDPI(0, 72, ImageType.RGB);
            assertThat(actualImage.getWidth()).isEqualTo(expectedImage.getWidth());
            assertThat(actualImage.getHeight()).isEqualTo(expectedImage.getHeight());
            // Flatten embeds a JPEG, so allow small channel differences from compression.
            long totalDifference = 0;
            for (int y = 0; y < actualImage.getHeight(); y++) {
                for (int x = 0; x < actualImage.getWidth(); x++) {
                    int before = expectedImage.getRGB(x, y);
                    int after = actualImage.getRGB(x, y);
                    totalDifference += Math.abs(((before >> 16) & 255) - ((after >> 16) & 255));
                    totalDifference += Math.abs(((before >> 8) & 255) - ((after >> 8) & 255));
                    totalDifference += Math.abs((before & 255) - (after & 255));
                }
            }
            double meanChannelError =
                    (double) totalDifference
                            / (actualImage.getWidth() * actualImage.getHeight() * 3);
            assertThat(meanChannelError).isLessThan(15.0);
        }
    }

    @ParameterizedTest
    @CsvSource({"0, 120, 180", "90, 180, 120", "180, 120, 180", "270, 180, 120"})
    void flatten_fullFlatten_matchesRenderedCropAndRotation(
            int rotation, float expectedWidth, float expectedHeight) throws Exception {
        assertFlattenedGeometry(
                new PDRectangle(200, 300),
                new PDRectangle(30, 40, 120, 180),
                rotation,
                expectedWidth,
                expectedHeight);
    }

    @Test
    void flatten_fullFlatten_preservesUnrotatedLandscapePageSize() throws Exception {
        assertFlattenedGeometry(new PDRectangle(320, 160), null, 0, 320, 160);
    }

    @Test
    void flatten_formsOnly_withAcroForm() throws Exception {
        MockMultipartFile file = createPdf();
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(true);

        PDDocument doc = Loader.loadPDF(file.getBytes());
        when(pdfDocumentFactory.load(file)).thenReturn(doc);

        ResponseEntity<Resource> response = controller.flatten(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(drainBody(response)).isNotEmpty();
    }

    @Test
    void flatten_formsOnly_noAcroForm() throws Exception {
        MockMultipartFile file = createPdf();
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(true);

        // Mock doc without acro form
        PDDocument doc = mock(PDDocument.class);
        PDDocumentCatalog catalog = mock(PDDocumentCatalog.class);
        when(pdfDocumentFactory.load(file)).thenReturn(doc);
        when(doc.getDocumentCatalog()).thenReturn(catalog);
        when(catalog.getAcroForm()).thenReturn(null);

        ResponseEntity<Resource> response = controller.flatten(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        drainBody(response);
        verify(doc).close();
    }

    @Test
    void flatten_formsOnly_withEmptyAcroForm() throws Exception {
        MockMultipartFile file = createPdf();
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(true);

        PDDocument doc = mock(PDDocument.class);
        PDDocumentCatalog catalog = mock(PDDocumentCatalog.class);
        PDAcroForm form = mock(PDAcroForm.class);
        when(pdfDocumentFactory.load(file)).thenReturn(doc);
        when(doc.getDocumentCatalog()).thenReturn(catalog);
        when(catalog.getAcroForm()).thenReturn(form);

        ResponseEntity<Resource> response = controller.flatten(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        verify(form).flatten();
    }

    @Test
    void flatten_ioException() throws Exception {
        MockMultipartFile file = createPdf();
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(true);

        when(pdfDocumentFactory.load(file)).thenThrow(new IOException("corrupt"));

        assertThatThrownBy(() -> controller.flatten(request)).isInstanceOf(IOException.class);
    }

    @Test
    void flatten_formsOnlyNull_treatedAsFalse() throws Exception {
        MockMultipartFile file = createPdf();
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(null);

        // When flattenOnlyForms is null/false, it does full flatten (render to image)
        // This requires real PDF rendering, so we use a real doc
        PDDocument doc = Loader.loadPDF(file.getBytes());
        PDDocument newDoc = new PDDocument();
        when(pdfDocumentFactory.load(file)).thenReturn(doc);
        when(pdfDocumentFactory.createNewDocumentBasedOnOldDocument(doc)).thenReturn(newDoc);

        ResponseEntity<Resource> response = controller.flatten(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(drainBody(response)).isNotEmpty();
    }

    @Test
    void flatten_formsOnlyFalse_fullFlatten() throws Exception {
        MockMultipartFile file = createPdf();
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(false);

        PDDocument doc = Loader.loadPDF(file.getBytes());
        PDDocument newDoc = new PDDocument();
        when(pdfDocumentFactory.load(file)).thenReturn(doc);
        when(pdfDocumentFactory.createNewDocumentBasedOnOldDocument(doc)).thenReturn(newDoc);

        ResponseEntity<Resource> response = controller.flatten(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    void flatten_fullFlatten_withCustomDpi() throws Exception {
        MockMultipartFile file = createPdf();
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(false);
        request.setRenderDpi(150);

        PDDocument doc = Loader.loadPDF(file.getBytes());
        PDDocument newDoc = new PDDocument();
        when(pdfDocumentFactory.load(file)).thenReturn(doc);
        when(pdfDocumentFactory.createNewDocumentBasedOnOldDocument(doc)).thenReturn(newDoc);

        ResponseEntity<Resource> response = controller.flatten(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    void flatten_fullFlatten_lowDpiClampedTo72() throws Exception {
        MockMultipartFile file = createPdf();
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(false);
        request.setRenderDpi(10); // Below minimum of 72

        PDDocument doc = Loader.loadPDF(file.getBytes());
        PDDocument newDoc = new PDDocument();
        when(pdfDocumentFactory.load(file)).thenReturn(doc);
        when(pdfDocumentFactory.createNewDocumentBasedOnOldDocument(doc)).thenReturn(newDoc);

        ResponseEntity<Resource> response = controller.flatten(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    }
}
