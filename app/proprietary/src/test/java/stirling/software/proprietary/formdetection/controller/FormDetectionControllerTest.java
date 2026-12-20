package stirling.software.proprietary.formdetection.controller;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.List;
import java.util.Optional;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.pdmodel.interactive.form.PDField;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.TempFileRegistry;
import stirling.software.proprietary.formdetection.inference.OnnxFormDetector;
import stirling.software.proprietary.formdetection.model.DetectedField;
import stirling.software.proprietary.formdetection.model.ModelCatalogEntry;
import stirling.software.proprietary.formdetection.render.PageRasterizer;
import stirling.software.proprietary.formdetection.service.FormDetectionModelManager;
import stirling.software.proprietary.formdetection.service.FormDetectionService;

import tools.jackson.databind.ObjectMapper;

class FormDetectionControllerTest {

    private MockMvc mvc(
            FormDetectionModelManager manager,
            OnnxFormDetector detector,
            PageRasterizer rasterizer) {
        // A real service over mocked collaborators, so the HTTP translation is exercised against
        // the pipeline's actual exceptions rather than a stubbed stand-in.
        FormDetectionController controller =
                new FormDetectionController(
                        provider(new FormDetectionService(manager, detector, rasterizer)),
                        Mockito.mock(CustomPDFDocumentFactory.class),
                        Mockito.mock(TempFileManager.class),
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
                .rasterize(Mockito.any(), Mockito.anyInt(), Mockito.anyInt(), Mockito.any());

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
                        Mockito.any(),
                        Mockito.anyInt(),
                        Mockito.eq(FormDetectionService.MAX_PAGES),
                        Mockito.any());
    }

    @Test
    void detectRejectsAnUnreadablePdfAsBadRequestNotAsAMissingDependency() throws Exception {
        PageRasterizer rasterizer = Mockito.mock(PageRasterizer.class);
        Mockito.doThrow(new PageRasterizer.UnreadablePdfException("corrupt", null))
                .when(rasterizer)
                .rasterize(Mockito.any(), Mockito.anyInt(), Mockito.anyInt(), Mockito.any());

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
                .rasterize(Mockito.any(), Mockito.anyInt(), Mockito.anyInt(), Mockito.any());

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

    private static MockMvc mvcWith(
            FormDetectionService service,
            CustomPDFDocumentFactory factory,
            TempFileManager tempFileManager) {
        FormDetectionController controller =
                new FormDetectionController(
                        provider(service), factory, tempFileManager, new ObjectMapper());
        return MockMvcBuilders.standaloneSetup(controller).build();
    }

    private static FormDetectionService serviceReturning(List<DetectedField> detections)
            throws IOException {
        FormDetectionService service = Mockito.mock(FormDetectionService.class);
        Mockito.when(service.detect(Mockito.any(byte[].class), Mockito.any()))
                .thenReturn(detections);
        return service;
    }

    private static CustomPDFDocumentFactory loading(byte[] pdfBytes) throws IOException {
        CustomPDFDocumentFactory factory = Mockito.mock(CustomPDFDocumentFactory.class);
        Mockito.when(
                        factory.load(
                                Mockito.any(org.springframework.web.multipart.MultipartFile.class)))
                .thenAnswer(invocation -> Loader.loadPDF(pdfBytes));
        return factory;
    }

    private static TempFileManager realTempFileManager() {
        return new TempFileManager(new TempFileRegistry(), new ApplicationProperties());
    }

    private static byte[] labeledFormPdf() throws IOException {
        try (PDDocument document = new PDDocument()) {
            PDPage page = new PDPage(new PDRectangle(612, 792));
            document.addPage(page);
            PDType1Font font = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
            try (PDPageContentStream content = new PDPageContentStream(document, page)) {
                drawText(content, font, "Invoice Number", 100, 604);
                drawText(content, font, "Customer Name", 100, 544);
                drawText(content, font, "I agree", 100, 484);
                drawRect(content, 230, 600, 150, 20);
                drawRect(content, 230, 540, 150, 20);
                drawRect(content, 230, 480, 16, 16);
            }
            try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                document.save(out);
                return out.toByteArray();
            }
        }
    }

    private static void drawText(
            PDPageContentStream content, PDType1Font font, String text, float x, float y)
            throws IOException {
        content.beginText();
        content.setFont(font, 12);
        content.newLineAtOffset(x, y);
        content.showText(text);
        content.endText();
    }

    private static void drawRect(
            PDPageContentStream content, float x, float y, float width, float height)
            throws IOException {
        content.addRect(x, y, width, height);
        content.stroke();
    }

    private static List<DetectedField> labeledDetections() {
        return List.of(
                new DetectedField("text", 0, new DetectedField.RectPt(230, 600, 150, 20), 0.9),
                new DetectedField("text", 0, new DetectedField.RectPt(230, 540, 150, 20), 0.88),
                new DetectedField("checkbox", 0, new DetectedField.RectPt(230, 480, 16, 16), 0.86));
    }

    @Test
    void detectJsonExposesSuggestedNamesAndLabels() throws Exception {
        byte[] pdfBytes = labeledFormPdf();
        mvcWith(serviceReturning(labeledDetections()), loading(pdfBytes), realTempFileManager())
                .perform(
                        multipart("/api/v1/form/form-detection/detect")
                                .file(
                                        new MockMultipartFile(
                                                "file", "test.pdf", "application/pdf", pdfBytes))
                                .param("applyToPdf", "false"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.detections.length()").value(3))
                .andExpect(jsonPath("$.detections[0].label").value("Invoice Number"))
                .andExpect(jsonPath("$.detections[0].suggestedName").value("invoice_number"))
                .andExpect(jsonPath("$.detections[1].label").value("Customer Name"))
                .andExpect(jsonPath("$.detections[1].suggestedName").value("customer_name"))
                .andExpect(jsonPath("$.detections[2].type").value("checkbox"))
                .andExpect(jsonPath("$.detections[2].label").value("I agree"))
                .andExpect(jsonPath("$.detections[2].suggestedName").value("i_agree"));
    }

    @Test
    void detectApplyToPdfCreatesNamedFieldsAndKeepsSummaryHeader() throws Exception {
        byte[] pdfBytes = labeledFormPdf();
        MvcResult result =
                mvcWith(
                                serviceReturning(labeledDetections()),
                                loading(pdfBytes),
                                realTempFileManager())
                        .perform(
                                multipart("/api/v1/form/form-detection/detect")
                                        .file(
                                                new MockMultipartFile(
                                                        "file",
                                                        "test.pdf",
                                                        "application/pdf",
                                                        pdfBytes))
                                        .param("applyToPdf", "true"))
                        .andExpect(status().isOk())
                        .andReturn();

        String summary = result.getResponse().getHeader(FormDetectionController.SUMMARY_HEADER);
        assertNotNull(summary);
        assertTrue(summary.contains("\"total\":3"), summary);
        assertTrue(summary.contains("\"text\":2"), summary);
        assertTrue(summary.contains("\"checkbox\":1"), summary);
        assertTrue(summary.contains("\"pagesWithFields\":1"), summary);

        byte[] appliedBytes = result.getResponse().getContentAsByteArray();
        try (PDDocument applied = Loader.loadPDF(appliedBytes)) {
            PDAcroForm form = applied.getDocumentCatalog().getAcroForm();
            assertNotNull(form);
            List<String> names = new java.util.ArrayList<>();
            for (PDField field : form.getFieldTree()) {
                names.add(field.getPartialName());
            }
            assertEquals(3, names.size());
            assertTrue(
                    names.containsAll(List.of("invoice_number", "customer_name", "i_agree")),
                    "fields should use semantic names, got " + names);
            assertEquals("Invoice Number", form.getField("invoice_number").getAlternateFieldName());
            assertEquals("Customer Name", form.getField("customer_name").getAlternateFieldName());
            assertEquals("I agree", form.getField("i_agree").getAlternateFieldName());
        }
    }
}
