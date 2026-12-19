package stirling.software.SPDF.controller.api.converters;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDType0Font;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.graphics.image.LosslessFactory;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;

import stirling.software.SPDF.model.api.converters.PdfToCsvRequest;
import stirling.software.SPDF.model.api.converters.TableExtractionRequest.TableDetection;
import stirling.software.SPDF.service.OfficeConversionService;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils.NothingToExtractException;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.officeconvert.OfficeConvert;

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

    private static PdfToCsvRequest request(String pages) {
        PdfToCsvRequest request = new PdfToCsvRequest();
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

    private static byte[] bytes(ResponseEntity<?> response) throws IOException {
        if (response.getBody() instanceof Resource resource) {
            try (InputStream in = resource.getInputStream()) {
                return in.readAllBytes();
            }
        }
        return (byte[]) response.getBody();
    }

    private static List<String> lines(ResponseEntity<?> response) throws IOException {
        return new String(bytes(response), StandardCharsets.UTF_8).lines().toList();
    }

    /** Each zip entry's name and lines, in order. */
    private static Map<String, List<String>> entries(ResponseEntity<?> response)
            throws IOException {
        Map<String, List<String>> out = new LinkedHashMap<>();
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(bytes(response)))) {
            for (ZipEntry e; (e = zip.getNextEntry()) != null; ) {
                out.put(
                        e.getName(),
                        new String(zip.readAllBytes(), StandardCharsets.UTF_8).lines().toList());
            }
        }
        return out;
    }

    @Test
    @DisplayName("a page with no table refuses and releases the output file")
    void blankPageRefuses() throws Exception {
        PdfToCsvRequest request = request("all");
        when(pdfDocumentFactory.load(request)).thenReturn(blankPages(2));

        assertThatThrownBy(() -> controller.pdfToCsv(request))
                .isInstanceOf(NothingToExtractException.class)
                .hasFieldOrPropertyWithValue("errorCode", "E088");
        verify(tempFiles.getFirst()).close();
    }

    @Test
    @DisplayName("points a scanned page with no text layer at OCR")
    void imageOnlyPageAsksForOcr() throws Exception {
        PdfToCsvRequest request = request("all");
        PDDocument doc = new PDDocument();
        PDPage page = new PDPage(PDRectangle.A4);
        doc.addPage(page);
        PDImageXObject image =
                LosslessFactory.createFromImage(
                        doc, new BufferedImage(20, 20, BufferedImage.TYPE_INT_RGB));
        try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
            cs.drawImage(image, 50, 50);
        }
        when(pdfDocumentFactory.load(request)).thenReturn(doc);

        assertThatThrownBy(() -> controller.pdfToCsv(request))
                .isInstanceOf(NothingToExtractException.class)
                .hasFieldOrPropertyWithValue("errorCode", "E090");
    }

    @ParameterizedTest
    @EnumSource(Borders.class)
    @DisplayName("writes the table row for row whatever borders it has")
    void tableBecomesCsv(Borders borders) throws Exception {
        PdfToCsvRequest request = request("all");
        when(pdfDocumentFactory.load(request)).thenReturn(tableDoc(borders));

        ResponseEntity<?> response = controller.pdfToCsv(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getHeaders().getContentType().toString()).startsWith("text/csv");
        assertThat(response.getHeaders().getContentDisposition().getFilename())
                .isEqualTo("table_extracted.csv");
        assertThat(lines(response)).containsExactlyElementsOf(TABLE_LINES);
    }

    private static final List<String> SECOND_TABLE_LINES =
            List.of(
                    "Code,Name,Qty,Price",
                    "B-1,Bolt,4,1.20",
                    "B-2,Nut,8,0.40",
                    "B-3,Washer,16,0.10");

    private static PDDocument twoTables() throws IOException {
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
        return doc;
    }

    @Test
    @DisplayName("zips one CSV per table when there are several")
    void twoTablesZipped() throws Exception {
        PdfToCsvRequest request = request("all");
        when(pdfDocumentFactory.load(request)).thenReturn(twoTables());

        ResponseEntity<?> response = controller.pdfToCsv(request);

        assertThat(response.getHeaders().getContentDisposition().getFilename())
                .isEqualTo("table_extracted.zip");
        Map<String, List<String>> entries = entries(response);
        assertThat(entries.keySet()).containsExactly("table_t1.csv", "table_t2.csv");
        assertThat(entries.get("table_t1.csv")).containsExactlyElementsOf(TABLE_LINES);
        assertThat(entries.get("table_t2.csv")).containsExactlyElementsOf(SECOND_TABLE_LINES);
        verify(tempFiles.getFirst()).close();
    }

    @Test
    @DisplayName("with singleFile, puts every table in one CSV separated by a blank line")
    void twoTablesOneFile() throws Exception {
        PdfToCsvRequest request = request("all");
        request.setSingleFile(true);
        when(pdfDocumentFactory.load(request)).thenReturn(twoTables());

        ResponseEntity<?> response = controller.pdfToCsv(request);

        assertThat(response.getHeaders().getContentDisposition().getFilename())
                .isEqualTo("table_extracted.csv");
        List<String> expected = new ArrayList<>(TABLE_LINES);
        expected.add("");
        expected.addAll(SECOND_TABLE_LINES);
        assertThat(lines(response)).containsExactlyElementsOf(expected);
    }

    @ParameterizedTest
    @EnumSource(TableDetection.class)
    @DisplayName("hands the table detection level to Office Convert, balanced unless asked")
    void tableDetectionReachesOfficeConvert(TableDetection detection) throws Exception {
        assertThat(request("all").getTableDetection()).isEqualTo(TableDetection.BALANCED);
        PdfToCsvRequest request = request("all");
        request.setTableDetection(detection);
        when(pdfDocumentFactory.load(request)).thenReturn(tableDoc(Borders.GRID));

        // Only the settings matter here; a page with no table may refuse.
        catchThrowable(() -> controller.pdfToCsv(request));

        ArgumentCaptor<OfficeConvert.Settings> settings =
                ArgumentCaptor.forClass(OfficeConvert.Settings.class);
        verify(officeConversionService)
                .convertPages(any(), any(), any(), eq("csv"), settings.capture());
        assertThat(settings.getValue().tableFilter().name()).isEqualTo(detection.name());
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
        PdfToCsvRequest request = request("all");
        when(pdfDocumentFactory.load(request)).thenReturn(doc);

        ResponseEntity<?> response = controller.pdfToCsv(request);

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
        PdfToCsvRequest request = request("1,3");
        when(pdfDocumentFactory.load(request)).thenReturn(tableOnPageThreeInheritingFonts());

        ResponseEntity<?> response = controller.pdfToCsv(request);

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
        PdfToCsvRequest request = request("all");
        when(pdfDocumentFactory.load(request)).thenThrow(new IOException("load boom"));

        assertThatThrownBy(() -> controller.pdfToCsv(request)).isInstanceOf(IOException.class);
        verify(tempFiles.getFirst()).close();
    }
}
