package stirling.software.SPDF.controller.api.misc;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdfwriter.compress.CompressParameters;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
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
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;

import stirling.software.SPDF.config.EndpointConfiguration;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.api.PDFFile;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils.PdfUnrepairableException;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.TempFileRegistry;

/** Runs the real in-process repairers on damaged PDFs, with Ghostscript unavailable. */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class RepairControllerTest {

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

    /** A classic-xref PDF whose pages each say "Page N". */
    private static byte[] textPdf(int pages) throws IOException {
        try (PDDocument document = new PDDocument();
                ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            PDType1Font font = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
            for (int i = 1; i <= pages; i++) {
                PDPage page = new PDPage(PDRectangle.A4);
                document.addPage(page);
                try (PDPageContentStream cs = new PDPageContentStream(document, page)) {
                    cs.beginText();
                    cs.setFont(font, 24);
                    cs.newLineAtOffset(72, 700);
                    cs.showText("Page " + i);
                    cs.endText();
                }
            }
            document.save(baos, CompressParameters.NO_COMPRESSION);
            return baos.toByteArray();
        }
    }

    /** Points the root page tree at an object that does not exist, keeping every offset. */
    private static byte[] breakPageTree(byte[] pdf) {
        String text = new String(pdf, StandardCharsets.ISO_8859_1);
        Matcher m =
                Pattern.compile("/Type /Pages\\s*/Kids \\[([^\\]]*)\\]", Pattern.DOTALL)
                        .matcher(text);
        assertTrue(m.find(), "fixture should have a page tree");
        String broken = String.format("%-" + m.group(1).length() + "s", "99999 0 R");
        return (text.substring(0, m.start(1)) + broken + text.substring(m.end(1)))
                .getBytes(StandardCharsets.ISO_8859_1);
    }

    /** Moves every xref entry 37 bytes off its object. */
    private static byte[] shiftXref(byte[] pdf) {
        String text = new String(pdf, StandardCharsets.ISO_8859_1);
        int xref = text.lastIndexOf("\nxref");
        Matcher m = Pattern.compile("(\\d{10}) (\\d{5}) n").matcher(text.substring(xref));
        StringBuilder sb = new StringBuilder(text.substring(0, xref));
        StringBuilder tail = new StringBuilder();
        while (m.find()) {
            m.appendReplacement(
                    tail, String.format("%010d %s n", Long.parseLong(m.group(1)) + 37, m.group(2)));
        }
        m.appendTail(tail);
        return sb.append(tail).toString().getBytes(StandardCharsets.ISO_8859_1);
    }

    private static PDFFile upload(String name, byte[] bytes) {
        PDFFile pdfFile = new PDFFile();
        pdfFile.setFileInput(
                new MockMultipartFile("fileInput", name, MediaType.APPLICATION_PDF_VALUE, bytes));
        return pdfFile;
    }

    private static byte[] body(ResponseEntity<Resource> response) throws IOException {
        try (InputStream in = response.getBody().getInputStream()) {
            return in.readAllBytes();
        }
    }

    private static void assertAllPagesBack(byte[] repaired, int pages) throws IOException {
        try (PDDocument doc = Loader.loadPDF(repaired)) {
            assertEquals(pages, doc.getNumberOfPages());
            String text = new PDFTextStripper().getText(doc);
            for (int i = 1; i <= pages; i++) {
                assertTrue(text.contains("Page " + i), "missing text of page " + i);
            }
        }
    }

    @Test
    @DisplayName("a healthy PDF comes back with every page")
    void healthyPdf() throws Exception {
        ResponseEntity<Resource> response =
                repairController.repairPdf(upload("ok.pdf", textPdf(2)));

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals(MediaType.APPLICATION_PDF, response.getHeaders().getContentType());
        assertAllPagesBack(body(response), 2);
    }

    @Test
    @DisplayName("a broken page tree is rebuilt, which qpdf and Ghostscript never did")
    void brokenPageTree() throws Exception {
        byte[] damaged = breakPageTree(textPdf(3));

        assertAllPagesBack(body(repairController.repairPdf(upload("tree.pdf", damaged))), 3);
    }

    @Test
    @DisplayName("a wrong cross-reference table is rebuilt")
    void shiftedXref() throws Exception {
        byte[] damaged = shiftXref(textPdf(3));

        assertAllPagesBack(body(repairController.repairPdf(upload("xref.pdf", damaged))), 3);
    }

    @Test
    @DisplayName("a file no engine can read is reported as unrepairable")
    void notAPdf() {
        PDFFile garbage =
                upload("junk.pdf", "this is not a pdf".getBytes(StandardCharsets.US_ASCII));

        assertThrows(PdfUnrepairableException.class, () -> repairController.repairPdf(garbage));
    }

    @Test
    @DisplayName("keeps the input name in the Content-Disposition header")
    void keepsFilename() throws Exception {
        ResponseEntity<Resource> response =
                repairController.repairPdf(upload("mydoc.pdf", textPdf(1)));

        String disposition = response.getHeaders().getFirst(HttpHeaders.CONTENT_DISPOSITION);
        assertNotNull(disposition);
        assertTrue(disposition.contains("mydoc.pdf"), disposition);
    }

    @Test
    @DisplayName("a name without an extension gets .pdf")
    void addsExtension() throws Exception {
        ResponseEntity<Resource> response = repairController.repairPdf(upload("noext", textPdf(1)));

        String disposition = response.getHeaders().getFirst(HttpHeaders.CONTENT_DISPOSITION);
        assertNotNull(disposition);
        assertTrue(disposition.contains("noext.pdf"), disposition);
    }
}
