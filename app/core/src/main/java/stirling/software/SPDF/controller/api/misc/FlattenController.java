package stirling.software.SPDF.controller.api.misc;

import java.io.File;
import java.io.IOException;
import java.nio.file.Path;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentInformation;
import org.apache.pdfbox.pdmodel.PDDocumentNameDictionary;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

import io.github.pixee.security.Filenames;
import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.api.misc.FlattenRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.MiscApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.PdfMetadataService;
import stirling.software.common.util.ApplicationContextProvider;
import stirling.software.common.util.ImageMemoryLimit;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.PdfPage;
import stirling.software.jpdfium.model.FlattenMode;
import stirling.software.jpdfium.model.PageSize;
import stirling.software.jpdfium.model.SaveOptions;

@MiscApi
@Slf4j
@RequiredArgsConstructor
public class FlattenController {

    // Default when the caller sends no renderDpi; an explicit request still wins up to maxDPI
    private static final int FLATTEN_RENDER_DPI = 300;

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/flatten",
            resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Flatten a PDF to images, or flatten only its form fields",
            description =
                    "By default every page becomes an image, so text can no longer be"
                            + " selected. flattenOnlyForms=true only merges form fields into the"
                            + " page.")
    public ResponseEntity<Resource> flatten(@ModelAttribute FlattenRequest request)
            throws Exception {
        MultipartFile file = request.getFileInput();
        Boolean flattenOnlyForms = request.getFlattenOnlyForms();
        if (Boolean.TRUE.equals(flattenOnlyForms)) {
            return flattenFormsOnly(file);
        }

        ApplicationProperties properties =
                ApplicationContextProvider.getBean(ApplicationProperties.class);
        Integer configuredMaxDpi = null;
        if (properties != null && properties.getSystem() != null) {
            configuredMaxDpi = properties.getSystem().getMaxDPI();
        }

        int maxDpi =
                (configuredMaxDpi != null && configuredMaxDpi > 0)
                        ? configuredMaxDpi
                        : FLATTEN_RENDER_DPI;

        Integer requestedDpi = request.getRenderDpi();
        // maxDpi is a ceiling; without an explicit request use the print-quality target
        int renderDpiTemp = Math.min(FLATTEN_RENDER_DPI, maxDpi);
        if (requestedDpi != null) {
            renderDpiTemp = Math.min(requestedDpi, maxDpi);
            renderDpiTemp = Math.max(renderDpiTemp, 72);
        }
        final int renderDpi = renderDpiTemp;

        // JPDFium flattens in place, so there is no extract-and-rebuild round-trip:
        // FULL rasterizes each page at the requested DPI.
        File tempInput = spoolInput(file);
        List<TempFile> temps = new ArrayList<>();
        try {
            TempFile decryptedInput = tempFileManager.createManagedTempFile(".pdf");
            temps.add(decryptedInput);
            TempFile renderedOutput = tempFileManager.createManagedTempFile(".pdf");
            temps.add(renderedOutput);
            Map<String, String> standardInfo;
            Map<String, String> customInfo;
            Path jpdfiumInput = tempInput.toPath();
            // PDFBox strips owner-only encryption; user-password and corrupt files keep
            // their existing 4xx mapping before JPDFium sees them.
            try (PDDocument source = pdfDocumentFactory.load(tempInput)) {
                boolean rewriteNeeded = source.isEncrypted();
                PDDocumentInformation info = source.getDocumentInformation();
                standardInfo = new java.util.LinkedHashMap<>();
                putIfPresent(standardInfo, "Title", info.getTitle());
                putIfPresent(standardInfo, "Author", info.getAuthor());
                putIfPresent(standardInfo, "Subject", info.getSubject());
                putIfPresent(standardInfo, "Keywords", info.getKeywords());
                putIfPresent(standardInfo, "Creator", info.getCreator());
                putIfPresent(standardInfo, "Producer", info.getProducer());
                putIfPresent(standardInfo, "CreationDate", pdfDate(info.getCreationDate()));
                putIfPresent(standardInfo, "ModDate", pdfDate(info.getModificationDate()));
                customInfo = PdfMetadataService.readCustomInfo(source);
                // Bake form values into the page before the raster pass, then drop the
                // interactive catalog entries a full flatten must not carry into the output.
                PDAcroForm acroForm = source.getDocumentCatalog().getAcroForm();
                if (acroForm != null) {
                    acroForm.flatten();
                    source.getDocumentCatalog().setAcroForm(null);
                    rewriteNeeded = true;
                }
                COSDictionary catalog = source.getDocumentCatalog().getCOSObject();
                if (catalog.containsKey(COSName.OUTLINES)) {
                    catalog.removeItem(COSName.OUTLINES);
                    rewriteNeeded = true;
                }
                PDDocumentNameDictionary names = source.getDocumentCatalog().getNames();
                if (names != null && names.getEmbeddedFiles() != null) {
                    names.setEmbeddedFiles(null);
                    rewriteNeeded = true;
                }
                if (rewriteNeeded) {
                    source.save(decryptedInput.getFile());
                    jpdfiumInput = decryptedInput.getFile().toPath();
                }
            }

            try (PdfDocument document = PdfDocument.open(jpdfiumInput)) {
                for (int i = 0; i < document.pageCount(); i++) {
                    try (PdfPage page = document.page(i)) {
                        PageSize size = page.size();
                        ImageMemoryLimit.requirePointSizeFits(
                                size.width(), size.height(), i + 1, renderDpi);
                    }
                }
                document.flatten(FlattenMode.FULL, renderDpi);
                standardInfo.forEach(document::setMetadata);
                customInfo.forEach(document::setMetadata);
                document.saveTo(renderedOutput.getFile().toPath(), SaveOptions.validated());
            } catch (RuntimeException e) {
                throw new IOException("JPDFium flatten failed", e);
            }

            TempFile result = renderedOutput;
            ResponseEntity<Resource> response =
                    WebResponseUtils.pdfFileToWebResponse(
                            result, Filenames.toSimpleFileName(file.getOriginalFilename()));
            temps.remove(result);
            return response;
        } finally {
            for (TempFile temp : temps) {
                temp.close();
            }
            tempFileManager.deleteTempFile(tempInput);
        }
    }

    private File spoolInput(MultipartFile file) throws IOException {
        TempFile spooled = tempFileManager.createManagedTempFile(".pdf");
        try {
            // transferTo moves the container's spooled upload instead of copying it again.
            file.transferTo(spooled.getFile().getAbsoluteFile());
            return spooled.getFile();
        } catch (IOException | RuntimeException e) {
            tempFileManager.deleteTempFile(spooled.getFile());
            throw e;
        }
    }

    private static void putIfPresent(Map<String, String> target, String key, String value) {
        if (value != null) {
            target.put(key, value);
        }
    }

    private static String pdfDate(Calendar calendar) {
        if (calendar == null) {
            return null;
        }
        SimpleDateFormat format = new SimpleDateFormat("yyyyMMddHHmmss", Locale.ROOT);
        format.setTimeZone(calendar.getTimeZone());
        int offsetMinutes = calendar.getTimeZone().getOffset(calendar.getTimeInMillis()) / 60_000;
        if (offsetMinutes == 0) {
            return "D:" + format.format(calendar.getTime()) + "Z";
        }
        char sign = offsetMinutes > 0 ? '+' : '-';
        int absolute = Math.abs(offsetMinutes);
        return "D:"
                + format.format(calendar.getTime())
                + sign
                + String.format(Locale.ROOT, "%02d'%02d'", absolute / 60, absolute % 60);
    }

    /**
     * JPDFium's ANNOTATIONS flatten mode bakes every visible annotation, not just form widgets.
     * Keep the form-only contract on PDFBox until JPDFium exposes a widget-only operation.
     */
    private ResponseEntity<Resource> flattenFormsOnly(MultipartFile file) throws IOException {
        try (PDDocument document = pdfDocumentFactory.load(file)) {
            PDAcroForm acroForm = document.getDocumentCatalog().getAcroForm();
            if (acroForm != null) {
                acroForm.flatten();
            }
            return WebResponseUtils.pdfDocToWebResponse(
                    document,
                    Filenames.toSimpleFileName(file.getOriginalFilename()),
                    tempFileManager);
        }
    }
}
