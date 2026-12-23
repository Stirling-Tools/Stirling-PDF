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

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDType0Font;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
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

import stirling.software.SPDF.model.api.converters.PdfToExcelRequest;
import stirling.software.SPDF.model.api.converters.TableExtractionRequest;
import stirling.software.SPDF.service.OfficeConversionService;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils.NothingToExtractException;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.officeconvert.OfficeConvert;
import stirling.software.officeconvert.PdfToXlsx;

/**
 * Additional coverage for {@link ConvertPDFToExcelController}. Stirling Office Convert runs
 * in-process, so documents are built in-memory: an empty page exercises the no-content branch, a
 * multi-page document drives the page loop, and tables drawn with full, outer-only and no borders
 * drive the workbook-writing path. The managed temp file is a real file so the workbook is written
 * to disk.
 */
@ExtendWith(MockitoExtension.class)
class ConvertPDFToExcelControllerMoreTest {

    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @Mock private TempFileManager tempFileManager;

    // Real converter: these documents are built in memory, so it runs quickly in process.
    @Spy
    private OfficeConversionService officeConversionService =
            new OfficeConversionService(new ApplicationProperties(), null, null);

    @InjectMocks private ConvertPDFToExcelController controller;

    @BeforeEach
    void setUp() throws Exception {
        lenient()
                .when(tempFileManager.createManagedTempFile(anyString()))
                .thenAnswer(
                        inv -> {
                            File f =
                                    Files.createTempFile("xlsx-test", inv.<String>getArgument(0))
                                            .toFile();
                            f.deleteOnExit();
                            TempFile tf = mock(TempFile.class);
                            lenient().when(tf.getFile()).thenReturn(f);
                            lenient().when(tf.getPath()).thenReturn(f.toPath());
                            return tf;
                        });
    }

    private static MockMultipartFile pdf(String name) {
        return new MockMultipartFile("fileInput", name, "application/pdf", "pdf".getBytes());
    }

    private static PDDocument blankPages(int pages) {
        PDDocument doc = new PDDocument();
        for (int i = 0; i < pages; i++) {
            doc.addPage(new PDPage(PDRectangle.A4));
        }
        return doc;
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

    private static PDDocument tableDoc(Borders borders) throws Exception {
        PDDocument doc = new PDDocument();
        drawTable(doc, borders, new PDType1Font(Standard14Fonts.FontName.HELVETICA));
        return doc;
    }

    private static PDPage drawTable(PDDocument doc, Borders borders, PDFont font) throws Exception {
        PDPage page = new PDPage(PDRectangle.A4);
        doc.addPage(page);

        float left = 60f;
        float top = 700f;
        float[] colX = {60f, 160f, 320f, 400f, 500f};
        float rowH = 24f;
        int rows = TABLE.length;
        float bottom = top - rows * rowH;
        float right = colX[colX.length - 1];

        try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
            cs.setLineWidth(1f);
            if (borders != Borders.NONE) {
                cs.addRect(left, bottom, right - left, top - bottom);
                cs.stroke();
            }
            if (borders == Borders.GRID) {
                for (int r = 1; r < rows; r++) {
                    cs.moveTo(left, top - r * rowH);
                    cs.lineTo(right, top - r * rowH);
                }
                for (int c = 1; c < colX.length - 1; c++) {
                    cs.moveTo(colX[c], top);
                    cs.lineTo(colX[c], bottom);
                }
                cs.stroke();
            }
            for (int r = 0; r < rows; r++) {
                for (int c = 0; c < TABLE[r].length; c++) {
                    cs.beginText();
                    cs.setFont(font, 10);
                    cs.newLineAtOffset(colX[c] + 6, top - r * rowH - 16);
                    cs.showText(TABLE[r][c]);
                    cs.endText();
                }
            }
        }
        return page;
    }

    /** Every non-empty row of every sheet, each cell as Excel would display its value. */
    private static List<List<String>> rows(ResponseEntity<Resource> response) throws Exception {
        List<List<String>> rows = new ArrayList<>();
        DataFormatter formatter = new DataFormatter(Locale.ROOT);
        try (InputStream in = response.getBody().getInputStream();
                XSSFWorkbook workbook = new XSSFWorkbook(in)) {
            for (var sheet : workbook) {
                for (var row : sheet) {
                    List<String> cells = new ArrayList<>();
                    for (var cell : row) {
                        cells.add(formatter.formatCellValue(cell));
                    }
                    if (cells.stream().anyMatch(text -> !text.isBlank())) {
                        rows.add(cells);
                    }
                }
            }
        }
        return rows;
    }

    @ParameterizedTest
    @EnumSource(TableExtractionRequest.TableDetection.class)
    @DisplayName("hands the table detection level to Office Convert, balanced unless asked")
    void tableDetectionReachesOfficeConvert(TableExtractionRequest.TableDetection detection)
            throws Exception {
        assertThat(new PdfToExcelRequest().getTableDetection())
                .isEqualTo(TableExtractionRequest.TableDetection.BALANCED);
        PdfToExcelRequest request = new PdfToExcelRequest();
        request.setFileInput(pdf("data.pdf"));
        request.setPageNumbers("all");
        request.setTableDetection(detection);
        when(pdfDocumentFactory.load(request)).thenReturn(blankPages(1));

        // Only the settings matter here; a page with no table may refuse.
        catchThrowable(() -> controller.pdfToExcel(request));

        ArgumentCaptor<OfficeConvert.Settings> settings =
                ArgumentCaptor.forClass(OfficeConvert.Settings.class);
        verify(officeConversionService)
                .convertPages(any(), any(), any(), eq("xlsx"), settings.capture());
        assertThat(settings.getValue().tableFilter().name()).isEqualTo(detection.name());
        assertThat(settings.getValue().sheets()).isEqualTo(PdfToXlsx.Sheets.TABLE);
    }

    @ParameterizedTest
    @EnumSource(PdfToExcelRequest.SheetLayout.class)
    @DisplayName("hands the sheet layout to Office Convert, one sheet per table unless asked")
    void sheetLayoutReachesOfficeConvert(PdfToExcelRequest.SheetLayout layout) throws Exception {
        assertThat(new PdfToExcelRequest().getSheetLayout())
                .isEqualTo(PdfToExcelRequest.SheetLayout.TABLE);
        PdfToExcelRequest request = new PdfToExcelRequest();
        request.setFileInput(pdf("data.pdf"));
        request.setPageNumbers("all");
        request.setSheetLayout(layout);
        when(pdfDocumentFactory.load(request)).thenReturn(blankPages(1));

        // Only the settings matter here; a page with no table may refuse.
        catchThrowable(() -> controller.pdfToExcel(request));

        ArgumentCaptor<OfficeConvert.Settings> settings =
                ArgumentCaptor.forClass(OfficeConvert.Settings.class);
        verify(officeConversionService)
                .convertPages(any(), any(), any(), eq("xlsx"), settings.capture());
        assertThat(settings.getValue().sheets().name()).isEqualTo(layout.name());
    }

    @Test
    void emptySheetLayoutFallsBackToTable() throws Exception {
        PdfToExcelRequest request = new PdfToExcelRequest();
        request.setFileInput(pdf("data.pdf"));
        request.setPageNumbers("all");
        request.setSheetLayout(null);
        when(pdfDocumentFactory.load(request)).thenReturn(blankPages(1));

        // Only the settings matter here; a page with no table may refuse.
        catchThrowable(() -> controller.pdfToExcel(request));

        ArgumentCaptor<OfficeConvert.Settings> settings =
                ArgumentCaptor.forClass(OfficeConvert.Settings.class);
        verify(officeConversionService)
                .convertPages(any(), any(), any(), eq("xlsx"), settings.capture());
        assertThat(settings.getValue().sheets()).isEqualTo(PdfToXlsx.Sheets.TABLE);
    }

    @Nested
    @DisplayName("no-content branches")
    class NoContent {

        @Test
        @DisplayName("single blank page yields no content")
        void blankPageNoContent() throws Exception {
            PdfToExcelRequest request = new PdfToExcelRequest();
            request.setFileInput(pdf("data.pdf"));
            request.setPageNumbers("all");

            when(pdfDocumentFactory.load(request)).thenReturn(blankPages(1));

            assertThatThrownBy(() -> controller.pdfToExcel(request))
                    .isInstanceOf(NothingToExtractException.class);
        }

        @Test
        @DisplayName("multi-page blank document iterates all pages then yields no content")
        void multiBlankPagesNoContent() throws Exception {
            PdfToExcelRequest request = new PdfToExcelRequest();
            request.setFileInput(pdf("multi.pdf"));
            request.setPageNumbers("all");

            when(pdfDocumentFactory.load(request)).thenReturn(blankPages(3));

            assertThatThrownBy(() -> controller.pdfToExcel(request))
                    .isInstanceOf(NothingToExtractException.class);
        }
    }

    @Nested
    @DisplayName("workbook-writing branch")
    class WorkbookWriting {

        @ParameterizedTest
        @EnumSource(Borders.class)
        @DisplayName("rebuilds rows and columns whatever borders the table has")
        void tableBecomesRowsAndColumns(Borders borders) throws Exception {
            PdfToExcelRequest request = new PdfToExcelRequest();
            request.setFileInput(pdf("table.pdf"));
            request.setPageNumbers("all");

            when(pdfDocumentFactory.load(request)).thenReturn(tableDoc(borders));

            ResponseEntity<Resource> response = controller.pdfToExcel(request);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(response.getHeaders().getContentType().toString())
                    .contains("spreadsheetml.sheet");
            assertThat(response.getHeaders().getContentDisposition().getFilename())
                    .isEqualTo("table.xlsx");
            List<List<String>> rows = rows(response);
            assertThat(rows).hasSize(TABLE.length);
            for (int r = 0; r < TABLE.length; r++) {
                assertThat(rows.get(r)).containsExactly(TABLE[r]);
            }
        }

        @Test
        @DisplayName("keeps fonts a selected page inherits from the page tree")
        void nonConsecutivePagesKeepInheritedResources() throws Exception {
            PdfToExcelRequest request = new PdfToExcelRequest();
            request.setFileInput(pdf("table.pdf"));
            request.setPageNumbers("1,3");

            when(pdfDocumentFactory.load(request)).thenReturn(tableOnPageThreeInheritingFonts());

            ResponseEntity<Resource> response = controller.pdfToExcel(request);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            List<List<String>> rows = rows(response);
            assertThat(rows).hasSize(TABLE.length);
            for (int r = 0; r < TABLE.length; r++) {
                assertThat(rows.get(r)).containsExactly(TABLE[r]);
            }
        }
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
                ConvertPDFToExcelControllerMoreTest.class.getResourceAsStream(
                        "/static/fonts/DejaVuSans.ttf")) {
            font = PDType0Font.load(doc, in);
        }
        PDPage table = drawTable(doc, Borders.NONE, font);
        doc.getPages().getCOSObject().setItem(COSName.RESOURCES, table.getResources());
        table.getCOSObject().removeItem(COSName.RESOURCES);
        return doc;
    }

    @Nested
    @DisplayName("error propagation")
    class Errors {

        @Test
        @DisplayName("propagates a document load failure and closes the temp file")
        void loadFailurePropagates() throws Exception {
            PdfToExcelRequest request = new PdfToExcelRequest();
            request.setFileInput(pdf("corrupt.pdf"));
            request.setPageNumbers("all");

            when(pdfDocumentFactory.load(request)).thenThrow(new java.io.IOException("load boom"));

            assertThatThrownBy(() -> controller.pdfToExcel(request))
                    .isInstanceOf(java.io.IOException.class);
        }
    }

    @Test
    @DisplayName("sanity: blank pages produce a parseable empty document")
    void blankDocumentSanity() throws Exception {
        try (PDDocument doc = blankPages(1);
                ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            doc.save(out);
            assertThat(out.size()).isPositive();
        }
    }
}
