package stirling.software.SPDF.controller.api.converters;

import java.io.IOException;
import java.nio.file.Path;
import java.util.List;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.model.api.PDFWithPageNums;
import stirling.software.SPDF.service.OfficeConversionService;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.Resource;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.ResponseEntity;
import stirling.software.officeconvert.OfficeConvert;
import stirling.software.officeconvert.PdfToXlsx;

@stirling.software.common.web.FormOrQueryParams
@jakarta.ws.rs.Path("/api/v1/convert")
@Tag(
        name = "Convert",
        description =
                """
                Convert PDFs to and from other formats (Word, images, HTML, Markdown, PDF/A, CBZ/CBR, EML, etc.).

                Typical uses:
                • Turn PDFs into Word or text for editing
                • Convert office files, images, HTML, or email (EML) into PDFs
                • Create PDF/A for long-term archiving
                • Export PDFs as images, HTML, CSV, or Markdown for search, analysis, or reuse
                """)
@Slf4j
@RequiredArgsConstructor
public class ConvertPDFToExcelController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;
    private final OfficeConversionService officeConversionService;

    @POST
    @jakarta.ws.rs.Path("/pdf/xlsx")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @ToolIO(produces = ToolFormat.EXCEL)
    @Operation(
            summary = "Convert a PDF to an Excel spreadsheet (XLSX)",
            description =
                    "Extracts tabular data from each page of a PDF and writes it into an Excel"
                            + " workbook, one sheet per table. Tables are found with or without"
                            + " ruled borders, and a table that continues across pages stays on"
                            + " one sheet. Scanned pages need OCR first.")
    public ResponseEntity<Resource> pdfToExcel(@BeanParam PDFWithPageNums request)
            throws Exception {
        String baseName =
                GeneralUtils.removeExtension(request.getFileInput().getOriginalFilename());

        TempFile tempOut = tempFileManager.createManagedTempFile(".xlsx");
        try (PDDocument document = pdfDocumentFactory.load(request)) {
            List<Integer> pages = request.getPageNumbersList(document, true);
            if (!writeWorkbook(document, pages, tempOut.getPath())) {
                tempOut.close();
                return ResponseEntity.noContent().build();
            }
        } catch (Exception e) {
            tempOut.close();
            throw e;
        }

        MediaType mediaType =
                MediaType.parseMediaType(
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        return WebResponseUtils.fileToWebResponse(tempOut, baseName + ".xlsx", mediaType);
    }

    private boolean writeWorkbook(PDDocument document, List<Integer> pages, Path out)
            throws IOException {
        if (pages.isEmpty()) {
            return false;
        }
        OfficeConvert.Settings settings =
                officeConversionService.settings().sheets(PdfToXlsx.Sheets.TABLE);
        if (consecutive(pages)) {
            // A run of pages converts in place, so sheet names keep the PDF's page numbers.
            officeConversionService.convert(
                    document, out, "xlsx", settings.pages(pages.getFirst(), pages.getLast()));
        } else {
            try (PDDocument chosen = new PDDocument()) {
                for (int page : pages) {
                    copyPage(document.getPage(page - 1), chosen);
                }
                officeConversionService.convert(chosen, out, "xlsx", settings);
            }
        }
        return OfficeConversionService.hasCells(out);
    }

    // importPage drops what a page inherits from its page tree, so without this a page whose fonts
    // sit on the tree root loses its text, and an inherited rotation lays the table out sideways.
    private static void copyPage(PDPage source, PDDocument target) throws IOException {
        PDPage copy = target.importPage(source);
        copy.setResources(source.getResources());
        copy.setMediaBox(source.getMediaBox());
        copy.setCropBox(source.getCropBox());
        copy.setRotation(source.getRotation());
    }

    private static boolean consecutive(List<Integer> pages) {
        for (int i = 1; i < pages.size(); i++) {
            if (pages.get(i) != pages.get(i - 1) + 1) {
                return false;
            }
        }
        return true;
    }
}
