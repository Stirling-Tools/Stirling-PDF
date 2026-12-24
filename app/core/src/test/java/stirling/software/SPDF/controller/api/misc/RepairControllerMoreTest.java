package stirling.software.SPDF.controller.api.misc;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationFreeText;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.MockedStatic;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;

import stirling.software.SPDF.config.EndpointConfiguration;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.api.PDFFile;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.ExceptionUtils.PdfUnrepairableException;
import stirling.software.common.util.ProcessExecutor;
import stirling.software.common.util.ProcessExecutor.ProcessExecutorResult;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.TempFileRegistry;
import stirling.software.jpdfium.doc.PdfRepair;
import stirling.software.jpdfium.doc.RepairResult;
import stirling.software.officeconvert.optimize.PdfOptimizer;

/**
 * Order of the repair chain: Office Convert, JPDFium, PDFBox, then Ghostscript. Each engine is
 * mocked statically so a test decides which one succeeds.
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class RepairControllerMoreTest {

    @org.mockito.Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @org.mockito.Mock private EndpointConfiguration endpointConfiguration;

    private RepairController repairController;
    private TempFileRegistry registry;
    private MockedStatic<PdfOptimizer> optimizer;
    private MockedStatic<PdfRepair> jpdfium;
    private MockedStatic<ProcessExecutor> processes;
    private ProcessExecutor ghostscript;

    @BeforeEach
    void setUp() {
        registry = new TempFileRegistry();
        TempFileManager tempFileManager =
                new TempFileManager(registry, new ApplicationProperties());
        repairController =
                new RepairController(pdfDocumentFactory, tempFileManager, endpointConfiguration);
        optimizer = mockStatic(PdfOptimizer.class);
        jpdfium = mockStatic(PdfRepair.class);
        processes = mockStatic(ProcessExecutor.class);
        ghostscript = mock(ProcessExecutor.class);
        processes
                .when(() -> ProcessExecutor.getInstance(ProcessExecutor.Processes.GHOSTSCRIPT))
                .thenReturn(ghostscript);
        jpdfium.when(PdfRepair::isSupported).thenReturn(true);
        when(endpointConfiguration.isGroupEnabled("Ghostscript")).thenReturn(false);
    }

    @AfterEach
    void tearDown() {
        processes.close();
        jpdfium.close();
        optimizer.close();
    }

    private static byte[] pdfBytes(int pages) throws IOException {
        try (PDDocument document = new PDDocument();
                ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            for (int i = 0; i < pages; i++) {
                document.addPage(new PDPage(PDRectangle.A4));
            }
            document.save(baos);
            return baos.toByteArray();
        }
    }

    private static PDFFile input() throws IOException {
        PDFFile pdfFile = new PDFFile();
        pdfFile.setFileInput(
                new MockMultipartFile(
                        "fileInput", "broken.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes(1)));
        return pdfFile;
    }

    private static int pagesIn(ResponseEntity<Resource> response) throws IOException {
        try (var in = response.getBody().getInputStream();
                PDDocument doc = org.apache.pdfbox.Loader.loadPDF(in.readAllBytes())) {
            return doc.getNumberOfPages();
        }
    }

    private static PdfOptimizer.Result optimizerResult(boolean rewritten) {
        return new PdfOptimizer.Result(1, 1, rewritten, 0, 0, 0, List.of());
    }

    private void officeConvertWrites(int pages) {
        optimizer
                .when(() -> PdfOptimizer.optimize(any(Path.class), any(Path.class), any()))
                .thenAnswer(
                        inv -> {
                            Files.write(inv.getArgument(1, Path.class), pdfBytes(pages));
                            return optimizerResult(true);
                        });
    }

    private void officeConvertThrows(IOException e) {
        optimizer
                .when(() -> PdfOptimizer.optimize(any(Path.class), any(Path.class), any()))
                .thenThrow(e);
    }

    private void jpdfiumReturns(RepairResult.Status status, int pages) {
        jpdfium.when(() -> PdfRepair.repairFile(any(Path.class), any(Path.class), anyInt()))
                .thenAnswer(
                        inv -> {
                            if (status != RepairResult.Status.FAILED) {
                                Files.write(inv.getArgument(1, Path.class), pdfBytes(pages));
                            }
                            return status;
                        });
    }

    private void pdfBoxFails() throws IOException {
        when(pdfDocumentFactory.load(any(File.class))).thenThrow(new IOException("unreadable"));
    }

    private static ProcessExecutorResult rc(int code) {
        ProcessExecutorResult result = mock(ProcessExecutorResult.class);
        when(result.getRc()).thenReturn(code);
        return result;
    }

    @Test
    @DisplayName("Office Convert's repair is used and nothing after it runs")
    void officeConvertFirst() throws Exception {
        officeConvertWrites(2);

        ResponseEntity<Resource> response = repairController.repairPdf(input());

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals(2, pagesIn(response));
        jpdfium.verify(() -> PdfRepair.repairFile(any(), any(), anyInt()), never());
        verify(pdfDocumentFactory, never()).load(any(File.class));
        processes.verify(() -> ProcessExecutor.getInstance(any()), never());
    }

    @Test
    @DisplayName("a file Office Convert leaves unchanged, such as a signed one, goes to JPDFium")
    void unchangedByOfficeConvertGoesToJpdfium() throws Exception {
        optimizer
                .when(() -> PdfOptimizer.optimize(any(Path.class), any(Path.class), any()))
                .thenReturn(optimizerResult(false));
        jpdfiumReturns(RepairResult.Status.FIXED, 3);

        ResponseEntity<Resource> response = repairController.repairPdf(input());

        assertEquals(3, pagesIn(response));
        verify(pdfDocumentFactory, never()).load(any(File.class));
    }

    @Test
    @DisplayName("an Office Convert failure falls back to JPDFium")
    void officeConvertFailureFallsBack() throws Exception {
        officeConvertThrows(new IOException("The PDF could not be opened"));
        jpdfiumReturns(RepairResult.Status.PARTIAL, 2);

        assertEquals(2, pagesIn(repairController.repairPdf(input())));
    }

    @Test
    @DisplayName("a cancelled job stays cancelled rather than trying the next engine")
    void interruptPropagates() throws Exception {
        officeConvertThrows(new InterruptedIOException("cancelled"));

        assertThrows(InterruptedIOException.class, () -> repairController.repairPdf(input()));
        jpdfium.verify(() -> PdfRepair.repairFile(any(), any(), anyInt()), never());
    }

    @Test
    @DisplayName("JPDFium is skipped where its repair is not built in")
    void unsupportedJpdfiumSkipped() throws Exception {
        officeConvertThrows(new IOException("no"));
        jpdfium.when(PdfRepair::isSupported).thenReturn(false);
        try (PDDocument doc = new PDDocument()) {
            doc.addPage(new PDPage());
            when(pdfDocumentFactory.load(any(File.class))).thenReturn(doc);

            assertEquals(1, pagesIn(repairController.repairPdf(input())));
        }
        jpdfium.verify(() -> PdfRepair.repairFile(any(), any(), anyInt()), never());
    }

    @Test
    @DisplayName("PDFBox runs when both in-process repairers fail, without Ghostscript")
    void pdfBoxAfterJpdfium() throws Exception {
        officeConvertThrows(new IOException("no"));
        jpdfiumReturns(RepairResult.Status.FAILED, 0);
        try (PDDocument doc = new PDDocument()) {
            doc.addPage(new PDPage());
            doc.addPage(new PDPage());
            when(pdfDocumentFactory.load(any(File.class))).thenReturn(doc);

            assertEquals(2, pagesIn(repairController.repairPdf(input())));
        }
        verify(pdfDocumentFactory, times(1)).load(any(File.class));
        processes.verify(() -> ProcessExecutor.getInstance(any()), never());
    }

    @Test
    @DisplayName("nothing able to read the file is reported as unrepairable")
    void allFailWithoutGhostscript() throws Exception {
        officeConvertThrows(new IOException("no"));
        jpdfiumReturns(RepairResult.Status.FAILED, 0);
        pdfBoxFails();

        PdfUnrepairableException thrown =
                assertThrows(
                        PdfUnrepairableException.class, () -> repairController.repairPdf(input()));
        assertEquals(ExceptionUtils.ErrorCode.PDF_UNREPAIRABLE.getCode(), thrown.getErrorCode());
        processes.verify(() -> ProcessExecutor.getInstance(any()), never());
        assertTrue(registry.getAllRegisteredFiles().isEmpty());
    }

    @Test
    @DisplayName("Ghostscript is the last resort when it is installed")
    void ghostscriptLastResort() throws Exception {
        officeConvertThrows(new IOException("no"));
        jpdfiumReturns(RepairResult.Status.FAILED, 0);
        pdfBoxFails();
        when(endpointConfiguration.isGroupEnabled("Ghostscript")).thenReturn(true);
        when(ghostscript.runCommandWithOutputHandling(any()))
                .thenAnswer(
                        inv -> {
                            List<String> cmd = inv.getArgument(0);
                            Files.write(Path.of(cmd.get(2)), pdfBytes(4));
                            return rc(0);
                        });

        assertEquals(4, pagesIn(repairController.repairPdf(input())));
        processes.verify(
                () -> ProcessExecutor.getInstance(eq(ProcessExecutor.Processes.GHOSTSCRIPT)),
                times(1));
    }

    @Test
    @DisplayName("Ghostscript's blank page for a file it could not read is not a repair")
    void ghostscriptBlankPlaceholderIsUnrepairable() throws Exception {
        officeConvertThrows(new IOException("no"));
        jpdfiumReturns(RepairResult.Status.FAILED, 0);
        pdfBoxFails();
        when(endpointConfiguration.isGroupEnabled("Ghostscript")).thenReturn(true);
        when(ghostscript.runCommandWithOutputHandling(any()))
                .thenAnswer(
                        inv -> {
                            List<String> cmd = inv.getArgument(0);
                            Files.write(Path.of(cmd.get(2)), pdfBytes(1));
                            return rc(0);
                        });

        assertThrows(PdfUnrepairableException.class, () -> repairController.repairPdf(input()));
        assertTrue(registry.getAllRegisteredFiles().isEmpty());
    }

    @Test
    @DisplayName("a page whose only content is an annotation is a real Ghostscript repair")
    void ghostscriptAnnotationOnlyPageIsKept() throws Exception {
        officeConvertThrows(new IOException("no"));
        jpdfiumReturns(RepairResult.Status.FAILED, 0);
        pdfBoxFails();
        when(endpointConfiguration.isGroupEnabled("Ghostscript")).thenReturn(true);
        when(ghostscript.runCommandWithOutputHandling(any()))
                .thenAnswer(
                        inv -> {
                            List<String> cmd = inv.getArgument(0);
                            try (PDDocument document = new PDDocument()) {
                                PDPage page = new PDPage(PDRectangle.A4);
                                PDAnnotationFreeText note = new PDAnnotationFreeText();
                                note.setRectangle(new PDRectangle(72, 72, 200, 40));
                                page.setAnnotations(List.of(note));
                                document.addPage(page);
                                document.save(cmd.get(2));
                            }
                            return rc(0);
                        });

        assertEquals(1, pagesIn(repairController.repairPdf(input())));
    }

    @Test
    @DisplayName("a blank page an earlier step can repair is returned")
    void blankPageFromAnEarlierStepIsKept() throws Exception {
        officeConvertWrites(1);

        assertEquals(1, pagesIn(repairController.repairPdf(input())));
    }

    @Test
    @DisplayName("a password-protected file asks for its password instead of a blank repair")
    void lockedFileReportsPassword() throws Exception {
        officeConvertThrows(new IOException("Cannot decrypt PDF, the password is incorrect"));
        jpdfiumReturns(RepairResult.Status.FAILED, 0);
        when(pdfDocumentFactory.load(any(File.class)))
                .thenThrow(ExceptionUtils.createPdfPasswordException(new IOException("locked")));
        when(endpointConfiguration.isGroupEnabled("Ghostscript")).thenReturn(true);

        assertThrows(
                ExceptionUtils.PdfPasswordException.class,
                () -> repairController.repairPdf(input()));
        processes.verify(() -> ProcessExecutor.getInstance(any()), never());
        assertTrue(registry.getAllRegisteredFiles().isEmpty());
    }

    @Test
    @DisplayName("a Ghostscript refusal is coded, not passed on with its temp paths")
    void ghostscriptRefusalIsCoded() throws Exception {
        officeConvertThrows(new IOException("no"));
        jpdfiumReturns(RepairResult.Status.FAILED, 0);
        pdfBoxFails();
        when(endpointConfiguration.isGroupEnabled("Ghostscript")).thenReturn(true);
        when(ghostscript.runCommandWithOutputHandling(any()))
                .thenThrow(new IOException("gs failed on /tmp/repair123.pdf"));

        PdfUnrepairableException thrown =
                assertThrows(
                        PdfUnrepairableException.class, () -> repairController.repairPdf(input()));
        assertFalse(thrown.getMessage().contains("/tmp/repair123.pdf"));
    }

    @Test
    @DisplayName("a Ghostscript interrupt propagates")
    void ghostscriptInterruptPropagates() throws Exception {
        officeConvertThrows(new IOException("no"));
        jpdfiumReturns(RepairResult.Status.FAILED, 0);
        pdfBoxFails();
        when(endpointConfiguration.isGroupEnabled("Ghostscript")).thenReturn(true);
        when(ghostscript.runCommandWithOutputHandling(any()))
                .thenThrow(new InterruptedException("cancelled"));

        assertThrows(InterruptedException.class, () -> repairController.repairPdf(input()));
    }
}
