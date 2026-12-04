package stirling.software.SPDF.controller.api.converters;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDType0Font;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;

import stirling.software.SPDF.model.api.PDFWithPageNums;
import stirling.software.SPDF.service.OfficeConversionService;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

/**
 * {@link ExtractCSVController} against the real in-process Office Convert. Documents are drawn in
 * memory, so each case states the table it expects back line for line.
 */
@ExtendWith(MockitoExtension.class)
class ExtractCSVControllerMoreTest {

    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @Mock private TempFileManager tempFileManager;

    @Spy
    private OfficeConversionService officeConversionService =
            new OfficeConversionService(new ApplicationProperties(), null, null);

    @InjectMocks private ExtractCSVController controller;

    private final List<TempFile> tempFiles = new ArrayList<>();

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
                            tempFiles.add(tf);
                            return tf;
                        });
    }

    private enum Borders {
        GRID,
        OUTER_ONLY,
        NONE
    }

    private static final String[][] TABLE = {
        {"Item", "Description", "Qty", "Total"},
        {"SKU-001", "Licence annual", "25", "3000.00"},
        {"SKU-002", "Support tier", "1", "900.00"},
        {"SKU-003", "Onboarding days", "3", "2250.00"}
    };

    private static final List<String> TABLE_LINES =
            List.of(
                    "Item,Description,Qty,Total",
                    "SKU-001,Licence annual,25,3000.00",
                    "SKU-002,Support tier,1,900.00",
                    "SKU-003,Onboarding days,3,2250.00");

    private static PDFWithPageNums request(String pages) {
        PDFWithPageNums request = new PDFWithPageNums();
        request.setFileInput(
                new MockMultipartFile(
                        "fileInput", "table.pdf", "application/pdf", "pdf".getBytes()));
        request.setPageNumbers(pages);
        return request;
    }

    private static PDDocument blankPages(int pages) {
        PDDocument doc = new PDDocument();
        for (int i = 0; i < pages; i++) {
            doc.addPage(new PDPage(PDRectangle.A4));
        }
        return doc;
    }

    private static PDType1Font helvetica() {
        return new PDType1Font(Standard14Fonts.FontName.HELVETICA);
    }

    private static PDDocument tableDoc(Borders borders) throws IOException {
        PDDocument doc = new PDDocument();
        PDPage page = new PDPage(PDRectangle.A4);
        doc.addPage(page);
        try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
            drawTable(cs, TABLE, borders, helvetica(), 700f);
        }
        return doc;
    }

    private static void drawTable(
            PDPageContentStream cs, String[][] table, Borders borders, PDFont font, float top)
            throws IOException {
        float[] colX = {60f, 160f, 320f, 400f, 500f};
        float rowH = 24f;
        float left = colX[0];
        float right = colX[colX.length - 1];
        float bottom = top - table.length * rowH;

        cs.setLineWidth(1f);
        if (borders != Borders.NONE) {
            cs.addRect(left, bottom, right - left, top - bottom);
            cs.stroke();
        }
        if (borders == Borders.GRID) {
            for (int r = 1; r < table.length; r++) {
                cs.moveTo(left, top - r * rowH);
                cs.lineTo(right, top - r * rowH);
            }
            for (int c = 1; c < colX.length - 1; c++) {
                cs.moveTo(colX[c], top);
                cs.lineTo(colX[c], bottom);
            }
            cs.stroke();
        }
        for (int r = 0; r < table.length; r++) {
            for (int c = 0; c < table[r].length; c++) {
                cs.beginText();
                cs.setFont(font, 10);
                cs.newLineAtOffset(colX[c] + 6, top - r * rowH - 16);
                cs.showText(table[r][c]);
                cs.endText();
            }
        }
    }

    private static String body(ResponseEntity<Resource> response) throws IOException {
        try (InputStream in = response.getBody().getInputStream()) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static List<String> lines(ResponseEntity<Resource> response) throws IOException {
        return body(response).lines().toList();
    }

    @Test
    @DisplayName("a page with no table returns no content and releases the output file")
    void blankPageNoContent() throws Exception {
        PDFWithPageNums request = request("all");
        when(pdfDocumentFactory.load(request)).thenReturn(blankPages(2));

        ResponseEntity<Resource> response = controller.pdfToCsv(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        verify(tempFiles.getFirst()).close();
    }

    @ParameterizedTest
    @EnumSource(Borders.class)
    @DisplayName("writes the table row for row whatever borders it has")
    void tableBecomesCsv(Borders borders) throws Exception {
        PDFWithPageNums request = request("all");
        when(pdfDocumentFactory.load(request)).thenReturn(tableDoc(borders));

        ResponseEntity<Resource> response = controller.pdfToCsv(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getHeaders().getContentType().toString()).startsWith("text/csv");
        assertThat(response.getHeaders().getContentDisposition().getFilename())
                .isEqualTo("table_extracted.csv");
        assertThat(lines(response)).containsExactlyElementsOf(TABLE_LINES);
    }

    @Test
    @DisplayName("separates two tables on a page with a blank line")
    void twoTablesOneFile() throws Exception {
        String[][] second = {
            {"Code", "Name", "Qty", "Price"},
            {"B-1", "Bolt", "4", "1.20"},
            {"B-2", "Nut", "8", "0.40"},
            {"B-3", "Washer", "16", "0.10"}
        };
        PDDocument doc = new PDDocument();
        PDPage page = new PDPage(PDRectangle.A4);
        doc.addPage(page);
        try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
            drawTable(cs, TABLE, Borders.NONE, helvetica(), 760f);
            cs.beginText();
            cs.setFont(helvetica(), 14);
            cs.newLineAtOffset(60, 560);
            cs.showText("Parts used on site, listed separately from the licences above.");
            cs.endText();
            drawTable(cs, second, Borders.NONE, helvetica(), 500f);
        }
        PDFWithPageNums request = request("all");
        when(pdfDocumentFactory.load(request)).thenReturn(doc);

        ResponseEntity<Resource> response = controller.pdfToCsv(request);

        List<String> expected = new ArrayList<>(TABLE_LINES);
        expected.add("");
        expected.addAll(
                List.of(
                        "Code,Name,Qty,Price",
                        "B-1,Bolt,4,1.20",
                        "B-2,Nut,8,0.40",
                        "B-3,Washer,16,0.10"));
        assertThat(lines(response)).containsExactlyElementsOf(expected);
    }

    @Test
    @DisplayName("writes cells a spreadsheet would evaluate as literal text")
    void formulaCellsAreLiteral() throws Exception {
        String[][] table = {
            {"Name", "Note", "Qty", "Amount"},
            {"alpha", "=1+2", "1", "-5.00"},
            {"beta", "@SUM(A1)", "2", "+7"},
            {"gamma", "-cmd", "3", "12.00"},
            {"delta", "plain", "4", "2.50"}
        };
        PDDocument doc = new PDDocument();
        PDPage page = new PDPage(PDRectangle.A4);
        doc.addPage(page);
        try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
            drawTable(cs, table, Borders.NONE, helvetica(), 700f);
        }
        PDFWithPageNums request = request("all");
        when(pdfDocumentFactory.load(request)).thenReturn(doc);

        ResponseEntity<Resource> response = controller.pdfToCsv(request);

        assertThat(lines(response))
                .containsExactly(
                        "Name,Note,Qty,Amount",
                        "alpha,'=1+2,1,-5.00",
                        "beta,'@SUM(A1),2,+7",
                        "gamma,'-cmd,3,12.00",
                        "delta,plain,4,2.50");
    }

    @Test
    @DisplayName("keeps fonts a selected page inherits from the page tree")
    void nonConsecutivePagesKeepInheritedResources() throws Exception {
        PDFWithPageNums request = request("1,3");
        when(pdfDocumentFactory.load(request)).thenReturn(tableOnPageThreeInheritingFonts());

        ResponseEntity<Resource> response = controller.pdfToCsv(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(lines(response)).containsExactlyElementsOf(TABLE_LINES);
    }

    /**
     * Blank pages 1 and 2, then the table on page 3 with its fonts on the page tree root. The font
     * is an embedded Identity-H font: PDFBox reads a page that lost its font with Helvetica, which
     * only decodes standard-encoded text.
     */
    private static PDDocument tableOnPageThreeInheritingFonts() throws Exception {
        PDDocument doc = blankPages(2);
        PDFont font;
        try (InputStream in =
                ExtractCSVControllerMoreTest.class.getResourceAsStream(
                        "/static/fonts/DejaVuSans.ttf")) {
            font = PDType0Font.load(doc, in);
        }
        PDPage page = new PDPage(PDRectangle.A4);
        doc.addPage(page);
        try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
            drawTable(cs, TABLE, Borders.NONE, font, 700f);
        }
        doc.getPages().getCOSObject().setItem(COSName.RESOURCES, page.getResources());
        page.getCOSObject().removeItem(COSName.RESOURCES);
        return doc;
    }

    @Test
    @DisplayName("propagates a document load failure and releases the output file")
    void loadFailurePropagates() throws Exception {
        PDFWithPageNums request = request("all");
        when(pdfDocumentFactory.load(request)).thenThrow(new IOException("load boom"));

        assertThatThrownBy(() -> controller.pdfToCsv(request)).isInstanceOf(IOException.class);
        verify(tempFiles.getFirst()).close();
    }
}
