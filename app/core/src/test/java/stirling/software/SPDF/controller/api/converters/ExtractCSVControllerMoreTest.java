package stirling.software.SPDF.controller.api.converters;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;

import stirling.software.SPDF.model.api.PDFWithPageNums;
import stirling.software.SPDF.service.OfficeConversionService;
import stirling.software.SPDF.service.PdfTableService;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

@ExtendWith(MockitoExtension.class)
class ExtractCSVControllerMoreTest {

    private static final float[] COLUMNS = {60, 160, 260, 360, 460};

    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @Mock private TempFileManager tempFileManager;

    @Spy
    private PdfTableService pdfTableService =
            new PdfTableService(
                    new OfficeConversionService(new ApplicationProperties(), null, null));

    @InjectMocks private ExtractCSVController controller;

    @BeforeEach
    void setUp() throws Exception {
        lenient()
                .when(tempFileManager.createManagedTempFile(anyString()))
                .thenAnswer(
                        inv -> {
                            File f =
                                    Files.createTempFile("csv-test", inv.<String>getArgument(0))
                                            .toFile();
                            f.deleteOnExit();
                            TempFile tf = mock(TempFile.class);
                            lenient().when(tf.getFile()).thenReturn(f);
                            lenient().when(tf.getPath()).thenReturn(f.toPath());
                            return tf;
                        });
    }

    private static MockMultipartFile pdf(String name) {
        return new MockMultipartFile(
                "fileInput", name, MediaType.APPLICATION_PDF_VALUE, "pdf".getBytes());
    }

    private static PDFWithPageNums request(String name, String pages) {
        PDFWithPageNums request = new PDFWithPageNums();
        request.setFileInput(pdf(name));
        request.setPageNumbers(pages);
        return request;
    }

    private static PDDocument tables(String... firstCells) throws Exception {
        PDDocument doc = new PDDocument();
        PDType1Font font = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
        for (String first : firstCells) {
            PDPage page = new PDPage(PDRectangle.A4);
            doc.addPage(page);
            if (first == null) {
                continue;
            }
            try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
                float top = 700;
                int rows = 8;
                for (int r = 0; r < rows; r++) {
                    float y = top - r * 18;
                    for (int c = 0; c < 4; c++) {
                        String text = r == 0 ? "Head" + c : r == 1 && c == 0 ? first : "v" + r + c;
                        cs.beginText();
                        cs.setFont(font, 9);
                        cs.newLineAtOffset(COLUMNS[c] + 4, y);
                        cs.showText(text);
                        cs.endText();
                    }
                }
                cs.setLineWidth(0.6f);
                float bottom = top - rows * 18 + 10;
                cs.addRect(COLUMNS[0], bottom, COLUMNS[4] - COLUMNS[0], top + 14 - bottom);
                for (int c = 1; c < 4; c++) {
                    cs.moveTo(COLUMNS[c], top + 14);
                    cs.lineTo(COLUMNS[c], bottom);
                }
                cs.stroke();
            }
        }
        return doc;
    }

    private static List<String> zipEntryNames(byte[] zipBytes) throws Exception {
        List<String> names = new ArrayList<>();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                names.add(entry.getName());
            }
        }
        return names;
    }

    @Test
    void blankPageReturnsNoContent() throws Exception {
        PDFWithPageNums request = request("data.pdf", "all");
        when(pdfDocumentFactory.load(request)).thenReturn(tables((String) null));

        ResponseEntity<?> response = controller.pdfToCsv(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
    }

    @Test
    void oneTableIsOneQuotedCsv() throws Exception {
        PDFWithPageNums request = request("report.pdf", "all");
        when(pdfDocumentFactory.load(request)).thenReturn(tables("Alice"));

        ResponseEntity<?> response = controller.pdfToCsv(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getHeaders().getContentType().toString()).startsWith("text/csv");
        assertThat(response.getHeaders().getContentDisposition().getFilename())
                .isEqualTo("report_extracted.csv");
        String body = response.getBody().toString();
        assertThat(body).startsWith("\"Head0\",\"Head1\",\"Head2\",\"Head3\"");
        assertThat(body).contains("\"Alice\",\"v11\",\"v12\",\"v13\"");
    }

    @Test
    void columnRulesWithoutRowRulesKeepOneRowPerLine() throws Exception {
        PDFWithPageNums request = request("ruled.pdf", "all");
        when(pdfDocumentFactory.load(request)).thenReturn(tables("Alice"));

        String body = controller.pdfToCsv(request).getBody().toString();

        assertThat(body.lines().count()).isEqualTo(8);
    }

    @Test
    void tablesOnSeveralPagesAreZippedByPage() throws Exception {
        PDFWithPageNums request = request("multi.pdf", "all");
        when(pdfDocumentFactory.load(request)).thenReturn(tables("a", "b"));

        ResponseEntity<?> response = controller.pdfToCsv(request);

        assertThat(response.getHeaders().getContentType())
                .isEqualTo(MediaType.APPLICATION_OCTET_STREAM);
        assertThat(response.getHeaders().getContentDisposition().getFilename())
                .isEqualTo("multi_extracted.zip");
        assertThat(zipEntryNames((byte[]) response.getBody()))
                .containsExactly("multi_p1_t1.csv", "multi_p2_t1.csv");
    }

    @Test
    void chosenPagesKeepTheirOwnNumbers() throws Exception {
        PDFWithPageNums request = request("pick.pdf", "1,3");
        when(pdfDocumentFactory.load(request)).thenReturn(tables("a", "b", "c"));

        ResponseEntity<?> response = controller.pdfToCsv(request);

        assertThat(zipEntryNames((byte[]) response.getBody()))
                .containsExactly("pick_p1_t1.csv", "pick_p3_t1.csv");
    }

    @Test
    void formulaCellsAreWrittenAsText() throws Exception {
        PDFWithPageNums request = request("table.pdf", "all");
        when(pdfDocumentFactory.load(request)).thenReturn(tables("=SUM(A1:A2)"));

        String body = controller.pdfToCsv(request).getBody().toString();

        assertThat(body).contains("\"'=SUM(A1:A2)\"").doesNotContain("\"=SUM(A1:A2)\"");
    }

    @Test
    void loadFailurePropagates() throws Exception {
        PDFWithPageNums request = request("corrupt.pdf", "all");
        when(pdfDocumentFactory.load(request)).thenThrow(new java.io.IOException("load boom"));

        assertThatThrownBy(() -> controller.pdfToCsv(request))
                .isInstanceOf(java.io.IOException.class);
    }
}
