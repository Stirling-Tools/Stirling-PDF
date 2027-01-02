package stirling.software.SPDF.controller.api.misc;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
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
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.TempFileRegistry;

/**
 * PDF 1.7 files with object streams and a missing or zero startxref must not repair to blank pages.
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class RepairControllerStartxrefTest {

    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @Mock private EndpointConfiguration endpointConfiguration;

    private RepairController repairController;

    @BeforeEach
    void setUp() throws IOException {
        TempFileManager tempFileManager =
                new TempFileManager(new TempFileRegistry(), new ApplicationProperties());
        repairController =
                new RepairController(pdfDocumentFactory, tempFileManager, endpointConfiguration);
        when(endpointConfiguration.isGroupEnabled("Ghostscript")).thenReturn(false);
        when(pdfDocumentFactory.load(any(File.class)))
                .thenAnswer(inv -> Loader.loadPDF(inv.getArgument(0, File.class)));
    }

    private static byte[] fixture(String name) throws IOException {
        try (InputStream in =
                RepairControllerStartxrefTest.class.getResourceAsStream("/repair/" + name)) {
            assertNotNull(in, "missing fixture " + name);
            return in.readAllBytes();
        }
    }

    private static PDFFile upload(String name, byte[] bytes) {
        PDFFile pdfFile = new PDFFile();
        pdfFile.setFileInput(
                new MockMultipartFile("fileInput", name, MediaType.APPLICATION_PDF_VALUE, bytes));
        return pdfFile;
    }

    private static void assertRecoveredContent(ResponseEntity<Resource> response)
            throws IOException {
        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals(MediaType.APPLICATION_PDF, response.getHeaders().getContentType());
        byte[] repaired;
        try (InputStream in = response.getBody().getInputStream()) {
            repaired = in.readAllBytes();
        }
        try (PDDocument doc = Loader.loadPDF(repaired)) {
            assertEquals(2, doc.getNumberOfPages());
            String text = new PDFTextStripper().getText(doc);
            assertTrue(text.contains("REPAIR-ALPHA"), "page 1 content was lost: " + text.strip());
            assertTrue(text.contains("REPAIR-BETA"), "page 2 content was lost: " + text.strip());
        }
    }

    @Test
    @DisplayName("a missing startxref recovers both pages instead of two blank pages")
    void missingStartxref() throws Exception {
        assertRecoveredContent(
                repairController.repairPdf(
                        upload(
                                "pdf17-missing-startxref.pdf",
                                fixture("pdf17-missing-startxref.pdf"))));
    }

    @Test
    @DisplayName("a zero startxref recovers both pages instead of two blank pages")
    void zeroStartxref() throws Exception {
        assertRecoveredContent(
                repairController.repairPdf(
                        upload("pdf17-zero-startxref.pdf", fixture("pdf17-zero-startxref.pdf"))));
    }

    @Test
    @DisplayName("intact and EOF-less controls keep their content")
    void controls() throws Exception {
        assertRecoveredContent(
                repairController.repairPdf(
                        upload("pdf17-intact.pdf", fixture("pdf17-intact.pdf"))));
        assertRecoveredContent(
                repairController.repairPdf(
                        upload("pdf17-no-eof.pdf", fixture("pdf17-no-eof.pdf"))));
    }
}
