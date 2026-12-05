package stirling.software.SPDF.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class PdfTableServiceTest {

    @TempDir Path dir;

    private final OfficeConversionService office = mock(OfficeConversionService.class);
    private final PdfTableService service = new PdfTableService(office);

    @Test
    void ruledGridOnAPageWithoutTablesIsKept() throws Exception {
        officeWrites(List.of("Sheet1"));
        Path xlsx = dir.resolve("out.xlsx");
        try (PDDocument doc = document(1)) {
            service.extract(doc, List.of(1), xlsx);
        }
        assertThat(sheets(xlsx)).containsExactly("Page 1");
        assertThat(firstRow(xlsx, "Page 1")).containsExactly("Item", "Qty", "Price");
    }

    @Test
    void pagesOfAPickedSelectionAreNamedByTheirOwnNumber() throws Exception {
        officeWrites(
                List.of("Page 1", "Page 2"),
                "Item",
                "Qty",
                "Price",
                "Bolt",
                "4",
                "1.20",
                "Nut",
                "9",
                "0.40");
        Path xlsx = dir.resolve("out.xlsx");
        try (PDDocument doc = document(3)) {
            service.extract(doc, List.of(1, 3), xlsx);
        }
        assertThat(sheets(xlsx)).containsExactly("Page 1", "Page 3");
    }

    @Test
    void tablesOfficeConvertAlreadyHoldsAreNotRepeated() throws Exception {
        officeWrites(
                List.of("Page 1"), "Item", "Qty", "Price", "Bolt", "4", "1.20", "Nut", "9", "0.40");
        Path xlsx = dir.resolve("out.xlsx");
        try (PDDocument doc = document(1)) {
            service.extract(doc, List.of(1), xlsx);
        }
        assertThat(sheets(xlsx)).containsExactly("Page 1");
        assertThat(firstRow(xlsx, "Page 1")).startsWith("Item", "Qty", "Price");
    }

    @Test
    void aPageWhoseTableOfficeConvertContinuedIsNotRefilled() throws Exception {
        officeWrites(
                List.of("Page 1"),
                "Item",
                "Qty",
                "Price",
                "Bolt",
                "4",
                "1.20",
                "Nut",
                "9",
                "0.40",
                "Item",
                "Qty",
                "Price",
                "Bolt",
                "4",
                "1.20",
                "Nut",
                "9",
                "0.40");
        Path xlsx = dir.resolve("out.xlsx");
        try (PDDocument doc = document(2)) {
            service.extract(doc, List.of(1, 2), xlsx);
        }
        assertThat(sheets(xlsx)).containsExactly("Page 1");
    }

    @Test
    void aGridOfficeConvertMissedOnTheSamePageIsAdded() throws Exception {
        officeWrites(List.of("Page 1"), "Summary", "Total");
        Path xlsx = dir.resolve("out.xlsx");
        try (PDDocument doc = document(1)) {
            service.extract(doc, List.of(1), xlsx);
        }
        assertThat(sheets(xlsx)).containsExactly("Page 1 Table 1", "Page 1 Table 2");
        assertThat(firstRow(xlsx, "Page 1 Table 1")).containsExactly("Summary", "Total");
        assertThat(firstRow(xlsx, "Page 1 Table 2")).containsExactly("Item", "Qty", "Price");
    }

    private void officeWrites(List<String> sheetNames, String... cells) throws IOException {
        doAnswer(
                        call -> {
                            try (XSSFWorkbook wb = new XSSFWorkbook();
                                    OutputStream out = Files.newOutputStream(call.getArgument(2))) {
                                for (String name : sheetNames) {
                                    Sheet sheet = wb.createSheet(name);
                                    if (!name.equals("Sheet1")) {
                                        Row row = sheet.createRow(0);
                                        String[] values =
                                                cells.length == 0
                                                        ? new String[] {"from office"}
                                                        : cells;
                                        for (int c = 0; c < values.length; c++) {
                                            row.createCell(c).setCellValue(values[c]);
                                        }
                                    }
                                }
                                wb.write(out);
                            }
                            return null;
                        })
                .when(office)
                .convertTables(any(), any(), any());
    }

    private static PDDocument document(int pages) throws IOException {
        PDDocument doc = new PDDocument();
        PDType1Font font = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
        String[][] cells = {{"Item", "Qty", "Price"}, {"Bolt", "4", "1.20"}, {"Nut", "9", "0.40"}};
        float left = 72;
        float top = 700;
        float width = 120;
        float height = 24;
        for (int p = 0; p < pages; p++) {
            PDPage page = new PDPage(PDRectangle.A4);
            doc.addPage(page);
            try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
                for (int r = 0; r <= cells.length; r++) {
                    cs.moveTo(left, top - r * height);
                    cs.lineTo(left + width * 3, top - r * height);
                }
                for (int c = 0; c <= 3; c++) {
                    cs.moveTo(left + c * width, top);
                    cs.lineTo(left + c * width, top - cells.length * height);
                }
                cs.stroke();
                for (int r = 0; r < cells.length; r++) {
                    for (int c = 0; c < 3; c++) {
                        cs.beginText();
                        cs.setFont(font, 10);
                        cs.newLineAtOffset(left + c * width + 6, top - r * height - 16);
                        cs.showText(cells[r][c]);
                        cs.endText();
                    }
                }
            }
        }
        return doc;
    }

    private static List<String> sheets(Path xlsx) throws IOException {
        List<String> names = new ArrayList<>();
        try (InputStream in = Files.newInputStream(xlsx);
                XSSFWorkbook wb = new XSSFWorkbook(in)) {
            for (Sheet sheet : wb) {
                names.add(sheet.getSheetName());
            }
        }
        return names;
    }

    private static List<String> firstRow(Path xlsx, String sheetName) throws IOException {
        List<String> values = new ArrayList<>();
        DataFormatter formatter = new DataFormatter();
        try (InputStream in = Files.newInputStream(xlsx);
                XSSFWorkbook wb = new XSSFWorkbook(in)) {
            wb.getSheet(sheetName).getRow(0).forEach(c -> values.add(formatter.formatCellValue(c)));
        }
        return values;
    }
}
