package stirling.software.SPDF.controller.api.converters;

import java.nio.file.Files;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.SPDF.service.OfficeConversionService;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.Resource;
import stirling.software.common.model.api.PDFFile;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/convert")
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
@RequiredArgsConstructor
public class ConvertPDFToHtml {

    private final TempFileManager tempFileManager;
    private final OfficeConversionService officeConversionService;

    @POST
    @Path("/pdf/html")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @ToolIO(produces = ToolFormat.ZIP)
    @Operation(
            summary = "Convert PDF to HTML",
            description = "This endpoint converts a PDF file to HTML format.")
    public ResponseEntity<Resource> processPdfToHTML(@BeanParam PDFFile file) throws Exception {
        MultipartFile inputFile = file.getFileInput();
        ResponseEntity<Resource> html =
                officeConversionService.convert(
                        inputFile, "html", MediaType.TEXT_HTML, officeConversionService.settings());
        TempFile zip = tempFileManager.createManagedTempFile(".zip");
        try (var in = html.getBody().getInputStream();
                var out = new ZipOutputStream(Files.newOutputStream(zip.getPath()))) {
            out.putNextEntry(new ZipEntry("index.html"));
            in.transferTo(out);
            out.closeEntry();
        } catch (Exception e) {
            zip.close();
            throw e;
        }
        return WebResponseUtils.fileToWebResponse(
                zip,
                GeneralUtils.generateFilename(inputFile.getOriginalFilename(), ".zip"),
                MediaType.valueOf("application/zip"));
    }
}
