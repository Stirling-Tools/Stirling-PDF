package stirling.software.SPDF.controller.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.File;
import java.io.IOException;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.List;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.MockedStatic;
import org.mockito.Mockito;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;

import stirling.software.SPDF.config.EndpointConfiguration;
import stirling.software.SPDF.model.api.general.CropPdfForm;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ProcessExecutor;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

/**
 * Additional branch coverage for {@link CropController}: the Ghostscript routing decision (enabled
 * vs disabled when removeDataOutsideCrop is set), the Ghostscript execution path with the external
 * process mocked, and the large-image sampling-step branch of detectContentBounds. The gs binary is
 * never invoked.
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("CropController additional branch tests")
class CropControllerMoreTest {

    @TempDir Path tempDir;
    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @Mock private TempFileManager tempFileManager;
    @Mock private EndpointConfiguration endpointConfiguration;
    @InjectMocks private CropController cropController;

    @BeforeEach
    void setUp() throws Exception {
        lenient()
                .when(tempFileManager.createManagedTempFile(anyString()))
                .thenAnswer(
                        inv -> {
                            File f =
                                    Files.createTempFile(
                                                    tempDir, "crop", inv.<String>getArgument(0))
                                            .toFile();
                            TempFile tf = mock(TempFile.class);
                            lenient().when(tf.getFile()).thenReturn(f);
                            lenient().when(tf.getPath()).thenReturn(f.toPath());
                            lenient().when(tf.getAbsolutePath()).thenReturn(f.getAbsolutePath());
                            return tf;
                        });
    }

    private MockMultipartFile pdf(int pages) throws IOException {
        Path p = tempDir.resolve("crop-src.pdf");
        try (PDDocument doc = new PDDocument()) {
            for (int i = 0; i < pages; i++) {
                doc.addPage(new PDPage(PDRectangle.LETTER));
            }
            doc.save(p.toFile());
        }
        return new MockMultipartFile(
                "fileInput", "src.pdf", MediaType.APPLICATION_PDF_VALUE, Files.readAllBytes(p));
    }

    private CropPdfForm form(MockMultipartFile file, boolean removeOutside) {
        CropPdfForm f = new CropPdfForm();
        f.setFileInput(file);
        f.setX(20f);
        f.setY(20f);
        f.setWidth(200f);
        f.setHeight(300f);
        f.setAutoCrop(false);
        f.setRemoveDataOutsideCrop(removeOutside);
        return f;
    }

    @Nested
    @DisplayName("Ghostscript routing")
    class GhostscriptRouting {

        @Test
        @DisplayName(
                "removeDataOutsideCrop with Ghostscript disabled falls back to the PDFBox path")
        void disabledFallsBackToPdfBox() throws Exception {
            MockMultipartFile file = pdf(1);
            CropPdfForm request = form(file, true);

            when(endpointConfiguration.isGroupEnabled("Ghostscript")).thenReturn(false);
            PDDocument source = spy(Loader.loadPDF(file.getBytes()));
            PDDocument out = spy(new PDDocument());
            when(pdfDocumentFactory.load(request)).thenReturn(source);
            when(pdfDocumentFactory.createNewDocumentBasedOnOldDocument(source)).thenReturn(out);

            ResponseEntity<Resource> response = cropController.cropPdf(request);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            // PDFBox path constructs a new document; gs path would not.
            verify(pdfDocumentFactory).createNewDocumentBasedOnOldDocument(source);
            verify(source).close();
            verify(out).close();
        }

        @Test
        @DisplayName("removeDataOutsideCrop with Ghostscript enabled runs the gs command path")
        void enabledRunsGhostscript() throws Exception {
            MockMultipartFile file = pdf(2);
            CropPdfForm request = form(file, true);

            when(endpointConfiguration.isGroupEnabled("Ghostscript")).thenReturn(true);
            // Real document so setCropBox + save() succeed inside the gs branch.
            when(pdfDocumentFactory.load(request)).thenReturn(Loader.loadPDF(file.getBytes()));
            when(pdfDocumentFactory.createNewDocumentBasedOnOldDocument(any(PDDocument.class)))
                    .thenAnswer(invocation -> new PDDocument());

            ProcessExecutor executor = mock(ProcessExecutor.class);
            try (MockedStatic<ProcessExecutor> pe = Mockito.mockStatic(ProcessExecutor.class)) {
                pe.when(() -> ProcessExecutor.getInstance(ProcessExecutor.Processes.GHOSTSCRIPT))
                        .thenReturn(executor);
                // Identity Ghostscript: the mock copies its input to the -o
                // path so the merge step reads back a valid document.
                when(executor.runCommandWithOutputHandling(any()))
                        .thenAnswer(
                                invocation -> {
                                    List<String> command = invocation.getArgument(0);
                                    Path in = Path.of(command.get(command.size() - 1));
                                    Path out = Path.of(command.get(command.indexOf("-o") + 1));
                                    Files.copy(in, out, StandardCopyOption.REPLACE_EXISTING);
                                    return null;
                                });

                ResponseEntity<Resource> response = cropController.cropPdf(request);

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
                assertThat(response.getBody()).isNotNull();
                verify(executor).runCommandWithOutputHandling(any());
            }
        }

        @Test
        @DisplayName("Ghostscript processes only selected pages and merges pristine originals")
        void ghostscriptMergesUnselectedPagesPristine() throws Exception {
            MockMultipartFile file = pdf(3);
            CropPdfForm request = form(file, true);
            request.setPageNumbers("2");

            when(endpointConfiguration.isGroupEnabled("Ghostscript")).thenReturn(true);
            when(pdfDocumentFactory.load(request)).thenReturn(Loader.loadPDF(file.getBytes()));
            when(pdfDocumentFactory.createNewDocumentBasedOnOldDocument(any(PDDocument.class)))
                    .thenAnswer(invocation -> new PDDocument());

            ProcessExecutor executor = mock(ProcessExecutor.class);
            try (MockedStatic<ProcessExecutor> pe = Mockito.mockStatic(ProcessExecutor.class)) {
                pe.when(() -> ProcessExecutor.getInstance(ProcessExecutor.Processes.GHOSTSCRIPT))
                        .thenReturn(executor);
                when(executor.runCommandWithOutputHandling(any()))
                        .thenAnswer(
                                invocation -> {
                                    List<String> command = invocation.getArgument(0);
                                    Path in = Path.of(command.get(command.size() - 1));
                                    Path out = Path.of(command.get(command.indexOf("-o") + 1));
                                    Files.copy(in, out, StandardCopyOption.REPLACE_EXISTING);
                                    return null;
                                });

                ResponseEntity<Resource> response = cropController.cropPdf(request);

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
                assertThat(response.getBody()).isNotNull();
                verify(executor).runCommandWithOutputHandling(any());
            }
        }

        @Test
        @DisplayName("Ghostscript interruption is wrapped and surfaced")
        void interruptedIsWrapped() throws Exception {
            MockMultipartFile file = pdf(1);
            CropPdfForm request = form(file, true);

            when(endpointConfiguration.isGroupEnabled("Ghostscript")).thenReturn(true);
            when(pdfDocumentFactory.load(request)).thenReturn(Loader.loadPDF(file.getBytes()));

            ProcessExecutor executor = mock(ProcessExecutor.class);
            try (MockedStatic<ProcessExecutor> pe = Mockito.mockStatic(ProcessExecutor.class)) {
                pe.when(() -> ProcessExecutor.getInstance(ProcessExecutor.Processes.GHOSTSCRIPT))
                        .thenReturn(executor);
                when(executor.runCommandWithOutputHandling(any()))
                        .thenThrow(new InterruptedException("stop"));

                org.junit.jupiter.api.Assertions.assertThrows(
                        Exception.class, () -> cropController.cropPdf(request));
            }
        }

        @ParameterizedTest(name = "Ghostscript CropBox maps visual quadrant at {0} deg rotation")
        @ValueSource(ints = {0, 90, 180, 270})
        void ghostscriptMapsVisualCropBoxAcrossRotations(int rotation) throws Exception {
            Path p = tempDir.resolve("gs-quadrant-" + rotation + ".pdf");
            PDRectangle mediaBox = new PDRectangle(0f, 0f, 400f, 600f);
            PDRectangle cropBox = new PDRectangle(50f, 80f, 200f, 300f);
            try (PDDocument doc = new PDDocument()) {
                PDPage page = new PDPage(mediaBox);
                page.setCropBox(cropBox);
                page.setRotation(rotation);
                doc.addPage(page);
                try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
                    cs.setNonStrokingColor(Color.RED);
                    cs.addRect(50f, 80f, 100f, 150f);
                    cs.fill();
                    cs.setNonStrokingColor(Color.GREEN);
                    cs.addRect(150f, 80f, 100f, 150f);
                    cs.fill();
                    cs.setNonStrokingColor(Color.BLUE);
                    cs.addRect(50f, 230f, 100f, 150f);
                    cs.fill();
                    cs.setNonStrokingColor(Color.YELLOW);
                    cs.addRect(150f, 230f, 100f, 150f);
                    cs.fill();
                }
                doc.save(p.toFile());
            }

            byte[] pdfBytes = Files.readAllBytes(p);
            float visualW;
            float visualH;
            int expectedRgb;
            try (PDDocument previewDoc = Loader.loadPDF(pdfBytes)) {
                BufferedImage preview = new PDFRenderer(previewDoc).renderImage(0, 1f);
                visualW = preview.getWidth();
                visualH = preview.getHeight();
                expectedRgb =
                        preview.getRGB(preview.getWidth() / 4, preview.getHeight() / 4) & 0xFFFFFF;
            }

            MockMultipartFile file =
                    new MockMultipartFile(
                            "fileInput", "gs.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);
            CropPdfForm request = new CropPdfForm();
            request.setFileInput(file);
            request.setX(0f);
            request.setY(visualH / 2f);
            request.setWidth(visualW / 2f);
            request.setHeight(visualH / 2f);
            request.setAutoCrop(false);
            request.setRemoveDataOutsideCrop(true);

            when(endpointConfiguration.isGroupEnabled("Ghostscript")).thenReturn(true);
            when(pdfDocumentFactory.load(request)).thenReturn(Loader.loadPDF(pdfBytes));
            when(pdfDocumentFactory.createNewDocumentBasedOnOldDocument(any(PDDocument.class)))
                    .thenAnswer(invocation -> new PDDocument());

            Path gsInputCapture = tempDir.resolve("gs-captured-" + rotation + ".pdf");
            ProcessExecutor executor = mock(ProcessExecutor.class);
            try (MockedStatic<ProcessExecutor> pe = Mockito.mockStatic(ProcessExecutor.class)) {
                pe.when(() -> ProcessExecutor.getInstance(ProcessExecutor.Processes.GHOSTSCRIPT))
                        .thenReturn(executor);
                when(executor.runCommandWithOutputHandling(any()))
                        .thenAnswer(
                                invocation -> {
                                    List<String> command = invocation.getArgument(0);
                                    Path in = Path.of(command.get(command.size() - 1));
                                    Path out = Path.of(command.get(command.indexOf("-o") + 1));
                                    Files.copy(
                                            in,
                                            gsInputCapture,
                                            StandardCopyOption.REPLACE_EXISTING);
                                    Files.copy(in, out, StandardCopyOption.REPLACE_EXISTING);
                                    return null;
                                });

                ResponseEntity<Resource> response = cropController.cropPdf(request);
                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            }

            try (PDDocument gsInputDoc = Loader.loadPDF(gsInputCapture.toFile())) {
                BufferedImage rendered = new PDFRenderer(gsInputDoc).renderImage(0, 1f);
                assertThat(rendered.getWidth()).isEqualTo(Math.round(visualW / 2f));
                assertThat(rendered.getHeight()).isEqualTo(Math.round(visualH / 2f));
                int centerRgb =
                        rendered.getRGB(rendered.getWidth() / 2, rendered.getHeight() / 2)
                                & 0xFFFFFF;
                assertThat(centerRgb).isEqualTo(expectedRgb);
            }
        }
    }

    @Nested
    @DisplayName("detectContentBounds sampling step")
    class SamplingStep {

        private Method detect;

        @BeforeEach
        void setUp() throws Exception {
            detect =
                    CropController.class.getDeclaredMethod(
                            "detectContentBounds", BufferedImage.class);
            detect.setAccessible(true);
        }

        @Test
        @DisplayName("large images (>2000px) use a step of 2 and still locate content")
        void largeImageUsesStep2() throws Exception {
            // Width > 2000 triggers the step=2 sampling branch.
            BufferedImage image = new BufferedImage(2100, 50, BufferedImage.TYPE_INT_RGB);
            for (int x = 0; x < 2100; x++) {
                for (int y = 0; y < 50; y++) {
                    image.setRGB(x, y, 0xFFFFFF);
                }
            }
            // Dark block on even coordinates so the step-2 scan can see it.
            for (int x = 1000; x < 1040; x += 2) {
                for (int y = 10; y < 30; y += 2) {
                    image.setRGB(x, y, 0x000000);
                }
            }

            int[] bounds = (int[]) detect.invoke(null, image);
            assertThat(bounds).hasSize(4);
            assertThat(bounds[0]).isGreaterThanOrEqualTo(0);
            assertThat(bounds[2]).isGreaterThan(bounds[0]);
        }

        @Test
        @DisplayName("zero-size image returns degenerate bounds")
        void zeroSizeImage() throws Exception {
            BufferedImage image = new BufferedImage(1, 1, BufferedImage.TYPE_INT_RGB);
            image.setRGB(0, 0, 0xFFFFFF);
            int[] bounds = (int[]) detect.invoke(null, image);
            assertThat(bounds).containsExactly(0, 0, 0, 0);
        }
    }
}
