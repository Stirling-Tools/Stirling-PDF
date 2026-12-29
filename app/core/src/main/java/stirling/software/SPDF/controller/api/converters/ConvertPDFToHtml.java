package stirling.software.SPDF.controller.api.converters;

import java.io.BufferedOutputStream;
import java.util.zip.Deflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;

import stirling.software.SPDF.service.OfficeConversionService;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.ConvertApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.api.PDFFile;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.WebResponseUtils;

@ConvertApi
@RequiredArgsConstructor
public class ConvertPDFToHtml {

    private final OfficeConversionService officeConversionService;

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/pdf/html",
            resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @ToolIO(produces = ToolFormat.ZIP)
    @Operation(
            summary = "Convert PDF to HTML",
            description = "This endpoint converts a PDF file to HTML format.")
    public ResponseEntity<Resource> processPdfToHTML(@ModelAttribute PDFFile file)
            throws Exception {
        MultipartFile inputFile = file.getFileInput();
        ResponseEntity<Resource> html =
                officeConversionService.convert(
                        inputFile, "html", MediaType.TEXT_HTML, officeConversionService.settings());
        Resource htmlBody = html.getBody();
        return WebResponseUtils.streamingFileToWebResponse(
                GeneralUtils.generateFilename(inputFile.getOriginalFilename(), ".zip"),
                MediaType.valueOf("application/zip"),
                out -> {
                    try (var in = htmlBody.getInputStream();
                            var zipOut =
                                    new ZipOutputStream(
                                            new BufferedOutputStream(out, 256 * 1024))) {
                        zipOut.setLevel(Deflater.BEST_SPEED);
                        zipOut.putNextEntry(new ZipEntry("index.html"));
                        in.transferTo(zipOut);
                        zipOut.closeEntry();
                    }
                });
    }
}
