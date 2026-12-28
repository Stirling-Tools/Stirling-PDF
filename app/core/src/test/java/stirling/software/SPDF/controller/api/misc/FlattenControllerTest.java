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
import java.util.List;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationText;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.pdmodel.interactive.form.PDTextField;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.apache.pdfbox.text.PDFTextStripper;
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
import org.springframework.web.multipart.MultipartFile;

import stirling.software.SPDF.model.api.misc.FlattenRequest;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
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
    @Mock private TempFileManager tempFileManager;
    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @InjectMocks private FlattenController controller;

    @BeforeEach
    void setUp() throws Exception {
        lenient()
                .when(pdfDocumentFactory.load(any(MultipartFile.class)))
                .thenAnswer(inv -> Loader.loadPDF(inv.<MultipartFile>getArgument(0).getBytes()));
        lenient()
                .when(pdfDocumentFactory.load(any(File.class)))
                .thenAnswer(inv -> Loader.loadPDF(inv.<File>getArgument(0)));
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
        lenient()
                .when(tempFileManager.convertMultipartFileToFile(any()))
                .thenAnswer(
                        inv -> {
                            File f = Files.createTempFile("test", ".pdf").toFile();
                            try (java.io.InputStream in =
                                    inv.<MultipartFile>getArgument(0).getInputStream()) {
                                Files.copy(
                                        in,
                                        f.toPath(),
                                        java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                            }
                            return f;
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
        MockMultipartFile file = createPdfWithForm();
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(true);

        ResponseEntity<Resource> response = controller.flatten(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        byte[] out = drainBody(response);
        assertThat(out).isNotEmpty();
        try (PDDocument flattened = Loader.loadPDF(out)) {
            assertThat(flattened.getNumberOfPages()).isEqualTo(1);
            assertThat(flattened.getPage(0).getAnnotations()).isEmpty();
            assertThat(new PDFTextStripper().getText(flattened)).contains("sample");
        }
    }

    @Test
    void flatten_formsOnly_noAcroForm() throws Exception {
        MockMultipartFile file = createPdf();
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(true);

        ResponseEntity<Resource> response = controller.flatten(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(drainBody(response)).isNotEmpty();
    }

    @Test
    void flatten_formsOnly_preservesNonWidgetAnnotations() throws Exception {
        MockMultipartFile file = createPdfWithFormAndTextAnnotation();
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(true);

        ResponseEntity<Resource> response = controller.flatten(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        try (PDDocument flattened = Loader.loadPDF(drainBody(response))) {
            assertThat(flattened.getPage(0).getAnnotations()).hasSize(1);
            assertThat(flattened.getPage(0).getAnnotations().get(0))
                    .isInstanceOf(PDAnnotationText.class);
        }
    }

    @Test
    void flatten_ioException() throws Exception {
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput",
                        "corrupt.pdf",
                        MediaType.APPLICATION_PDF_VALUE,
                        "not a pdf".getBytes());
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(true);

        assertThatThrownBy(() -> controller.flatten(request)).isInstanceOf(IOException.class);
    }

    @Test
    void flatten_formsOnlyNull_treatedAsFalse() throws Exception {
        MockMultipartFile file = createPdf();
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(null);

        // When flattenOnlyForms is null/false, it does full flatten (page rasterization)
        ResponseEntity<Resource> response = controller.flatten(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        byte[] out = drainBody(response);
        assertThat(out).isNotEmpty();
        try (PDDocument flattened = Loader.loadPDF(out)) {
            assertThat(flattened.getNumberOfPages()).isEqualTo(1);
        }
    }

    @Test
    void flatten_formsOnlyFalse_fullFlatten() throws Exception {
        MockMultipartFile file = createPdf();
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(false);

        ResponseEntity<Resource> response = controller.flatten(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        byte[] out = drainBody(response);
        assertThat(out).isNotEmpty();
        try (PDDocument flattened = Loader.loadPDF(out)) {
            assertThat(flattened.getNumberOfPages()).isEqualTo(1);
            // Rasterized pages carry no extractable text
            String text = new org.apache.pdfbox.text.PDFTextStripper().getText(flattened);
            assertThat(text.trim()).isEmpty();
        }
    }

    @Test
    void flatten_fullFlatten_preservesMetadataAndCustomInfo() throws Exception {
        Path path = tempDir.resolve("metadata.pdf");
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage(PDRectangle.LETTER);
            doc.addPage(page);
            doc.getDocumentInformation().setTitle("Flatten Title");
            doc.getDocumentInformation().setAuthor("Flatten Author");
            doc.getDocumentInformation().setCustomMetadataValue("MSIP_Label_Test_Enabled", "true");
            doc.save(path.toFile());
        }
        MockMultipartFile file =
                new MockMultipartFile(
                        "fileInput",
                        "metadata.pdf",
                        MediaType.APPLICATION_PDF_VALUE,
                        Files.readAllBytes(path));
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(false);

        ResponseEntity<Resource> response = controller.flatten(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        try (PDDocument flattened = Loader.loadPDF(drainBody(response))) {
            assertThat(flattened.getDocumentInformation().getTitle()).isEqualTo("Flatten Title");
            assertThat(flattened.getDocumentInformation().getAuthor()).isEqualTo("Flatten Author");
            assertThat(
                            flattened
                                    .getDocumentInformation()
                                    .getCustomMetadataValue("MSIP_Label_Test_Enabled"))
                    .isEqualTo("true");
            assertThat(new org.apache.pdfbox.text.PDFTextStripper().getText(flattened).trim())
                    .isEmpty();
        }
    }

    @Test
    void flatten_fullFlatten_withCustomDpi() throws Exception {
        MockMultipartFile file = createPdf();
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(file);
        request.setFlattenOnlyForms(false);
        request.setRenderDpi(150);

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

        ResponseEntity<Resource> response = controller.flatten(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    void flatten_fullFlatten_deletesSpooledUpload() throws Exception {
        java.util.concurrent.atomic.AtomicReference<File> spooled =
                new java.util.concurrent.atomic.AtomicReference<>();
        org.mockito.Mockito.doAnswer(
                        inv -> {
                            File f =
                                    Files.createTempFile("test", inv.<String>getArgument(0))
                                            .toFile();
                            if (spooled.get() == null) {
                                spooled.set(f);
                            }
                            TempFile tf = mock(TempFile.class);
                            org.mockito.Mockito.lenient().when(tf.getFile()).thenReturn(f);
                            org.mockito.Mockito.lenient().when(tf.getPath()).thenReturn(f.toPath());
                            return tf;
                        })
                .when(tempFileManager)
                .createManagedTempFile(anyString());

        FlattenRequest request = new FlattenRequest();
        request.setFileInput(createPdf());
        request.setFlattenOnlyForms(false);

        assertThat(controller.flatten(request).getStatusCode()).isEqualTo(HttpStatus.OK);
        org.mockito.Mockito.verify(tempFileManager).deleteTempFile(spooled.get());
    }

    @Test
    void flatten_fullFlatten_oversizedPageRejectedBeforeRasterizing() throws Exception {
        Path path = tempDir.resolve("huge.pdf");
        try (PDDocument doc = new PDDocument()) {
            // ~100000 x 100000 px at the default 300 dpi; far over any render budget
            PDPage page = new PDPage(new PDRectangle(50000f, 50000f));
            doc.addPage(page);
            doc.save(path.toFile());
        }
        FlattenRequest request = new FlattenRequest();
        request.setFileInput(
                new MockMultipartFile(
                        "fileInput",
                        "huge.pdf",
                        MediaType.APPLICATION_PDF_VALUE,
                        Files.readAllBytes(path)));
        request.setFlattenOnlyForms(false);

        assertThatThrownBy(() -> controller.flatten(request))
                .isInstanceOf(ExceptionUtils.OutOfMemoryDpiException.class)
                .hasMessageContaining("Page 1 at 300 DPI");
    }

    private MockMultipartFile createPdfWithForm() throws IOException {
        Path path = tempDir.resolve("form.pdf");
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage(PDRectangle.LETTER);
            doc.addPage(page);
            PDAcroForm acroForm = new PDAcroForm(doc);
            acroForm.setDefaultAppearance("/Helv 12 Tf 0 g");
            PDResources resources = new PDResources();
            resources.put(
                    COSName.getPDFName("Helv"),
                    new PDType1Font(Standard14Fonts.FontName.HELVETICA));
            acroForm.setDefaultResources(resources);
            doc.getDocumentCatalog().setAcroForm(acroForm);
            org.apache.pdfbox.pdmodel.interactive.form.PDTextField field =
                    new org.apache.pdfbox.pdmodel.interactive.form.PDTextField(acroForm);
            field.setPartialName("name");
            org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget widget =
                    new org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget();
            widget.setRectangle(new PDRectangle(50, 700, 200, 20));
            widget.setPage(page);
            page.getAnnotations().add(widget);
            field.setWidgets(List.of(widget));
            acroForm.getFields().add(field);
            field.setValue("sample");
            doc.save(path.toFile());
        }
        return new MockMultipartFile(
                "fileInput", "form.pdf", MediaType.APPLICATION_PDF_VALUE, Files.readAllBytes(path));
    }

    private MockMultipartFile createPdfWithFormAndTextAnnotation() throws IOException {
        Path path = tempDir.resolve("form-and-note.pdf");
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage(PDRectangle.LETTER);
            doc.addPage(page);
            PDAcroForm form = new PDAcroForm(doc);
            form.setDefaultAppearance("/Helv 12 Tf 0 g");
            PDResources resources = new PDResources();
            resources.put(
                    COSName.getPDFName("Helv"),
                    new PDType1Font(Standard14Fonts.FontName.HELVETICA));
            form.setDefaultResources(resources);
            doc.getDocumentCatalog().setAcroForm(form);
            PDTextField field = new PDTextField(form);
            field.setPartialName("name");
            form.getFields().add(field);
            PDAnnotationWidget widget = field.getWidgets().get(0);
            widget.setRectangle(new PDRectangle(50, 700, 120, 20));
            widget.setPage(page);
            page.getAnnotations().add(widget);
            field.setValue("sample");
            PDAnnotationText note = new PDAnnotationText();
            note.setRectangle(new PDRectangle(50, 600, 20, 20));
            note.setContents("keep this note");
            note.setPage(page);
            page.getAnnotations().add(note);
            doc.save(path.toFile());
        }
        return new MockMultipartFile(
                "fileInput",
                "form-and-note.pdf",
                MediaType.APPLICATION_PDF_VALUE,
                Files.readAllBytes(path));
    }
}
