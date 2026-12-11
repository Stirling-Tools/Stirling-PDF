package stirling.software.SPDF.controller.api.converters;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;

import stirling.software.SPDF.config.swagger.CsvConversionResponse;
import stirling.software.SPDF.model.api.converters.PdfToCsvRequest;
import stirling.software.SPDF.service.OfficeConversionService;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.ConvertApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolArity;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.PdfUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.officeconvert.OfficeConvert;
import stirling.software.officeconvert.PdfToXlsx;

@ConvertApi
@RequiredArgsConstructor
public class ExtractCSVController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;
    private final OfficeConversionService officeConversionService;

    private static final MediaType CSV = MediaType.parseMediaType("text/csv");

    @AutoJobPostMapping(
            value = "/pdf/csv",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @CsvConversionResponse
    @ToolIO(produces = ToolFormat.CSV, arity = ToolArity.SIMO)
    @Operation(
            summary = "Extracts the tables in a PDF to CSV",
            description =
                    "Extracts the tables from the selected pages of a PDF. By default each table"
                            + " is its own CSV, zipped when there is more than one; with"
                            + " singleFile, every table goes in one CSV with a blank line between"
                            + " tables. Tables are found with or without ruled borders, and a"
                            + " table that continues across pages stays one table. Scanned pages"
                            + " need OCR first.")
    public ResponseEntity<?> pdfToCsv(@ModelAttribute PdfToCsvRequest request) throws Exception {
        String baseName =
                GeneralUtils.removeExtension(request.getFileInput().getOriginalFilename());
        boolean singleFile = request.isSingleFile();

        TempFile tempOut = tempFileManager.createManagedTempFile(singleFile ? ".csv" : ".zip");
        List<byte[]> tables = List.of();
        try (PDDocument document = pdfDocumentFactory.load(request)) {
            List<Integer> pages = request.getPageNumbersList(document, true);
            boolean empty = pages.isEmpty();
            if (!empty) {
                OfficeConvert.Settings settings =
                        officeConversionService.settings(request.getTableDetection());
                officeConversionService.convertPages(
                        document,
                        pages,
                        tempOut.getPath(),
                        "csv",
                        singleFile ? settings : settings.csvFiles(PdfToXlsx.CsvFiles.PER_TABLE));
                if (singleFile) {
                    empty = !OfficeConversionService.hasValues(tempOut.getPath());
                } else {
                    tables = tablesInOrder(tempOut.getPath());
                    empty = tables.isEmpty();
                }
            }
            if (empty) {
                throw PdfUtils.looksImageOnly(document, pages)
                        ? ExceptionUtils.createNoTextLayerException()
                        : ExceptionUtils.createNoTablesFoundException();
            }
        } catch (Exception e) {
            tempOut.close();
            throw e;
        }

        if (singleFile) {
            return WebResponseUtils.fileToWebResponse(tempOut, baseName + "_extracted.csv", CSV);
        }
        tempOut.close();
        if (tables.size() == 1) {
            return WebResponseUtils.bytesToWebResponse(
                    tables.getFirst(), baseName + "_extracted.csv", CSV);
        }
        return WebResponseUtils.bytesToWebResponse(
                zip(tables, baseName),
                baseName + "_extracted.zip",
                MediaType.APPLICATION_OCTET_STREAM);
    }

    private static List<byte[]> tablesInOrder(Path zip) throws IOException {
        List<byte[]> tables = new ArrayList<>();
        try (ZipInputStream in = new ZipInputStream(Files.newInputStream(zip))) {
            while (in.getNextEntry() != null) {
                tables.add(in.readAllBytes());
            }
        }
        return tables;
    }

    private static byte[] zip(List<byte[]> tables, String baseName) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(bytes)) {
            for (int i = 0; i < tables.size(); i++) {
                zip.putNextEntry(new ZipEntry(baseName + "_t" + (i + 1) + ".csv"));
                zip.write(tables.get(i));
                zip.closeEntry();
            }
        }
        return bytes.toByteArray();
    }
}
