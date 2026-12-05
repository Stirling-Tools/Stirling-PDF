package stirling.software.SPDF.controller.api.converters;

import java.io.ByteArrayOutputStream;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import org.apache.commons.csv.CSVFormat;
import org.apache.commons.csv.CSVPrinter;
import org.apache.commons.csv.QuoteMode;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.poi.openxml4j.opc.OPCPackage;
import org.apache.poi.openxml4j.opc.PackageAccess;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.CsvConversionResponse;
import stirling.software.SPDF.model.api.PDFWithPageNums;
import stirling.software.SPDF.service.PdfTableService;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.ConvertApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolArity;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.CsvSanitizer;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;

@ConvertApi
@Slf4j
@RequiredArgsConstructor
public class ExtractCSVController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;
    private final PdfTableService pdfTableService;

    @AutoJobPostMapping(
            value = "/pdf/csv",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @CsvConversionResponse
    @ToolIO(produces = ToolFormat.CSV, arity = ToolArity.SIMO)
    @Operation(
            summary = "Extracts a CSV document from a PDF",
            description =
                    "This operation takes an input PDF file and returns CSV file of whole page.")
    public ResponseEntity<?> pdfToCsv(@ModelAttribute PDFWithPageNums request) throws Exception {
        String baseName = getBaseName(request.getFileInput().getOriginalFilename());
        List<CsvEntry> csvEntries;

        try (PDDocument document = pdfDocumentFactory.load(request);
                TempFile workbook = tempFileManager.createManagedTempFile(".xlsx")) {
            List<Integer> pages = request.getPageNumbersList(document, true);
            if (pages.isEmpty()) {
                return ResponseEntity.noContent().build();
            }
            pdfTableService.extract(document, pages, workbook.getPath());
            csvEntries = readTables(workbook.getPath(), pages, baseName);
        }

        if (csvEntries.isEmpty()) {
            return ResponseEntity.noContent().build();
        } else if (csvEntries.size() == 1) {
            return createCsvResponse(csvEntries.getFirst(), baseName);
        } else {
            return createZipResponse(csvEntries, baseName);
        }
    }

    private List<CsvEntry> readTables(Path xlsx, List<Integer> pages, String baseName)
            throws Exception {
        CSVFormat format =
                CSVFormat.EXCEL.builder().setEscape('"').setQuoteMode(QuoteMode.ALL).build();
        DataFormatter formatter = new DataFormatter(Locale.ROOT);
        List<CsvEntry> entries = new ArrayList<>();
        try (OPCPackage pkg = OPCPackage.open(xlsx.toFile(), PackageAccess.READ);
                XSSFWorkbook wb = new XSSFWorkbook(pkg)) {
            for (int s = 0; s < wb.getNumberOfSheets(); s++) {
                Sheet sheet = wb.getSheetAt(s);
                StringWriter sw = new StringWriter();
                boolean any = false;
                try (CSVPrinter printer = format.print(sw)) {
                    for (Row row : sheet) {
                        List<String> values = new ArrayList<>();
                        for (int c = 0; c < Math.max(0, row.getLastCellNum()); c++) {
                            Cell cell = row.getCell(c);
                            values.add(cell == null ? "" : formatter.formatCellValue(cell));
                        }
                        if (values.stream().allMatch(String::isBlank)) {
                            continue;
                        }
                        printer.printRecord(CsvSanitizer.sanitizeRow(values));
                        any = true;
                    }
                }
                if (any) {
                    entries.add(
                            new CsvEntry(
                                    entryName(baseName, sheet.getSheetName(), pages, s),
                                    sw.toString()));
                }
            }
        }
        return entries;
    }

    private String entryName(String baseName, String sheetName, List<Integer> pages, int index) {
        Matcher m = PdfTableService.SHEET_NAME.matcher(sheetName);
        if (!m.matches()) {
            return generateEntryName(baseName, pages.getFirst(), index + 1);
        }
        int page = Integer.parseInt(m.group(1));
        int table = m.group(2) == null ? 1 : Integer.parseInt(m.group(2));
        return generateEntryName(baseName, page, table);
    }

    private ResponseEntity<byte[]> createZipResponse(List<CsvEntry> entries, String baseName)
            throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (ZipOutputStream zipOut = new ZipOutputStream(baos)) {
            for (CsvEntry entry : entries) {
                ZipEntry zipEntry = new ZipEntry(entry.filename());
                zipOut.putNextEntry(zipEntry);
                zipOut.write(entry.content().getBytes(StandardCharsets.UTF_8));
                zipOut.closeEntry();
            }
        }

        return WebResponseUtils.bytesToWebResponse(
                baos.toByteArray(),
                baseName + "_extracted.zip",
                MediaType.APPLICATION_OCTET_STREAM);
    }

    private ResponseEntity<String> createCsvResponse(CsvEntry entry, String baseName) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentDisposition(
                ContentDisposition.builder("attachment")
                        .filename(baseName + "_extracted.csv")
                        .build());
        headers.setContentType(MediaType.parseMediaType("text/csv"));

        return ResponseEntity.ok().headers(headers).body(entry.content());
    }

    private String generateEntryName(String baseName, int pageNum, int tableIndex) {
        return String.format(Locale.ROOT, "%s_p%d_t%d.csv", baseName, pageNum, tableIndex);
    }

    private String getBaseName(String filename) {
        return GeneralUtils.removeExtension(filename);
    }

    private record CsvEntry(String filename, String content) {}
}
