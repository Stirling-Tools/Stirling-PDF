package stirling.software.proprietary.formdetection.controller;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.Mockito;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.TempFileManager;
import stirling.software.proprietary.formdetection.inference.OnnxFormDetector;
import stirling.software.proprietary.formdetection.model.ModelCatalogEntry;
import stirling.software.proprietary.formdetection.render.PageRasterizer;
import stirling.software.proprietary.formdetection.service.FormDetectionModelManager;
import stirling.software.proprietary.formdetection.service.FormDetectionService;

import tools.jackson.databind.ObjectMapper;

class FormDetectionControllerTest {

    @TempDir Path tempDir;

    private MockMvc mvc(
            FormDetectionModelManager manager, OnnxFormDetector detector, PageRasterizer rasterizer)
            throws java.io.IOException {
        // A real service over mocked collaborators, so the HTTP translation is exercised against
        // the pipeline's actual exceptions rather than a stubbed stand-in.
        TempFileManager tempFileManager = Mockito.mock(TempFileManager.class);
        Mockito.when(tempFileManager.convertMultipartFileToFile(Mockito.any()))
                .thenAnswer(
                        inv -> {
                            org.springframework.web.multipart.MultipartFile file =
                                    inv.getArgument(0);
                            Path path = Files.createTempFile(tempDir, "detect-", ".pdf");
                            try (java.io.InputStream in = file.getInputStream()) {
                                Files.copy(
                                        in,
                                        path,
                                        java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                            }
                            return path.toFile();
                        });
        FormDetectionController controller =
                new FormDetectionController(
                        provider(new FormDetectionService(manager, detector, rasterizer)),
                        Mockito.mock(CustomPDFDocumentFactory.class),
                        tempFileManager,
                        new ObjectMapper());
        return MockMvcBuilders.standaloneSetup(controller).build();
    }

    @SuppressWarnings("unchecked")
    private static ObjectProvider<FormDetectionService> provider(FormDetectionService service) {
        ObjectProvider<FormDetectionService> p = Mockito.mock(ObjectProvider.class);
        Mockito.when(p.getIfAvailable()).thenReturn(service);
        return p;
    }

    private MockMultipartFile pdf() {
        return new MockMultipartFile("file", "test.pdf", "application/pdf", "%PDF-1.4".getBytes());
    }

    /** A rasterizer that renders nothing, so the detector is never reached. */
    private PageRasterizer noPages() {
        return Mockito.mock(PageRasterizer.class);
    }

    private FormDetectionModelManager readyManager() {
        FormDetectionModelManager manager = Mockito.mock(FormDetectionModelManager.class);
        Mockito.when(manager.isReady()).thenReturn(true);
        Mockito.when(manager.getActiveEntry()).thenReturn(Optional.of(new ModelCatalogEntry()));
        return manager;
    }

    @Test
    void detectReturns503WhenModelNotReady() throws Exception {
        FormDetectionModelManager manager = Mockito.mock(FormDetectionModelManager.class);
        Mockito.when(manager.isReady()).thenReturn(false);

        mvc(manager, Mockito.mock(OnnxFormDetector.class), Mockito.mock(PageRasterizer.class))
                .perform(multipart("/api/v1/form/form-detection/detect").file(pdf()))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.reason").value("DEPENDENCY"));
    }

    @Test
    void detectReturnsEmptyDetectionsForBlankRender() throws Exception {
        mvc(readyManager(), Mockito.mock(OnnxFormDetector.class), noPages())
                .perform(
                        multipart("/api/v1/form/form-detection/detect")
                                .file(pdf())
                                .param("applyToPdf", "false"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.detections").isArray())
                .andExpect(jsonPath("$.detections").isEmpty());
    }

    @Test
    void detectRejectsPdfsOverThePageLimit() throws Exception {
        PageRasterizer rasterizer = Mockito.mock(PageRasterizer.class);
        Mockito.doThrow(
                        new PageRasterizer.PageLimitExceededException(
                                FormDetectionService.MAX_PAGES + 1, FormDetectionService.MAX_PAGES))
                .when(rasterizer)
                .rasterize(
                        Mockito.any(Path.class), Mockito.anyInt(), Mockito.anyInt(), Mockito.any());

        mvc(readyManager(), Mockito.mock(OnnxFormDetector.class), rasterizer)
                .perform(multipart("/api/v1/form/form-detection/detect").file(pdf()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.reason").value("LIMIT"));
    }

    @Test
    void detectPassesThePageLimitToTheRasterizerSoItIsCheckedBeforeRendering() throws Exception {
        PageRasterizer rasterizer = noPages();

        mvc(readyManager(), Mockito.mock(OnnxFormDetector.class), rasterizer)
                .perform(
                        multipart("/api/v1/form/form-detection/detect")
                                .file(pdf())
                                .param("applyToPdf", "false"))
                .andExpect(status().isOk());

        Mockito.verify(rasterizer)
                .rasterize(
                        Mockito.any(Path.class),
                        Mockito.anyInt(),
                        Mockito.eq(FormDetectionService.MAX_PAGES),
                        Mockito.any());
    }

    @Test
    void detectRejectsAnUnreadablePdfAsBadRequestNotAsAMissingDependency() throws Exception {
        PageRasterizer rasterizer = Mockito.mock(PageRasterizer.class);
        Mockito.doThrow(new PageRasterizer.UnreadablePdfException("corrupt", null))
                .when(rasterizer)
                .rasterize(
                        Mockito.any(Path.class), Mockito.anyInt(), Mockito.anyInt(), Mockito.any());

        mvc(readyManager(), Mockito.mock(OnnxFormDetector.class), rasterizer)
                .perform(multipart("/api/v1/form/form-detection/detect").file(pdf()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.reason").value("INVALID_PDF"));
    }

    @Test
    void detectRejectsAnEmptyUploadBeforeTouchingTheEngine() throws Exception {
        PageRasterizer rasterizer = Mockito.mock(PageRasterizer.class);
        MockMultipartFile empty =
                new MockMultipartFile("file", "empty.pdf", "application/pdf", new byte[0]);

        mvc(readyManager(), Mockito.mock(OnnxFormDetector.class), rasterizer)
                .perform(multipart("/api/v1/form/form-detection/detect").file(empty))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.reason").value("INVALID_PDF"));

        Mockito.verifyNoInteractions(rasterizer);
    }

    @Test
    void detectStillReports503WhenTheEngineItselfIsUnavailable() throws Exception {
        PageRasterizer rasterizer = Mockito.mock(PageRasterizer.class);
        Mockito.doThrow(new IllegalStateException("ONNX Runtime is unavailable"))
                .when(rasterizer)
                .rasterize(
                        Mockito.any(Path.class), Mockito.anyInt(), Mockito.anyInt(), Mockito.any());

        mvc(readyManager(), Mockito.mock(OnnxFormDetector.class), rasterizer)
                .perform(multipart("/api/v1/form/form-detection/detect").file(pdf()))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.reason").value("DEPENDENCY"));
    }

    @Test
    void detectToleratesOutOfRangeConfThreshold() throws Exception {
        mvc(readyManager(), Mockito.mock(OnnxFormDetector.class), noPages())
                .perform(
                        multipart("/api/v1/form/form-detection/detect")
                                .file(pdf())
                                .param("confThreshold", "-42")
                                .param("applyToPdf", "false"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.detections").isEmpty());
    }
}
