package stirling.software.SPDF.controller.api.converters;

import org.apache.commons.io.FilenameUtils;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import io.github.pixee.security.Filenames;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.model.api.converters.ConvertPdfToEpubRequest;
import stirling.software.SPDF.model.api.converters.ConvertPdfToEpubRequest.OutputFormat;
import stirling.software.SPDF.model.api.converters.ConvertPdfToEpubRequest.TargetDevice;
import stirling.software.SPDF.service.OfficeConversionService;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.Resource;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;
import stirling.software.officeconvert.EbookOptions;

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
@Slf4j
public class ConvertPDFToEpubController {

    private static final String DEFAULT_EXTENSION = "pdf";

    private final OfficeConversionService officeConversionService;

    @POST
    @Path("/pdf/epub")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @ToolIO(produces = ToolFormat.EBOOK)
    @Operation(
            summary = "Convert PDF to EPUB/AZW3",
            description =
                    "Convert a PDF file to an EPUB or AZW3 ebook using Stirling Office Convert.")
    public ResponseEntity<Resource> convertPdfToEpub(@BeanParam ConvertPdfToEpubRequest request)
            throws Exception {

        MultipartFile inputFile = request.getFileInput();
        if (inputFile == null || inputFile.isEmpty()) {
            throw new IllegalArgumentException("No input file provided");
        }

        boolean detectChapters = !Boolean.FALSE.equals(request.getDetectChapters());
        TargetDevice targetDevice =
                request.getTargetDevice() == null
                        ? TargetDevice.TABLET_PHONE_IMAGES
                        : request.getTargetDevice();
        OutputFormat outputFormat =
                request.getOutputFormat() == null ? OutputFormat.EPUB : request.getOutputFormat();

        String originalFilename = Filenames.toSimpleFileName(inputFile.getOriginalFilename());
        if (originalFilename == null || originalFilename.isBlank()) {
            originalFilename = "document." + DEFAULT_EXTENSION;
        }

        String extension = FilenameUtils.getExtension(originalFilename);
        if (extension.isBlank()) {
            throw new IllegalArgumentException("Unable to determine file type");
        }

        if (!DEFAULT_EXTENSION.equalsIgnoreCase(extension)) {
            throw new IllegalArgumentException("Input file must be a PDF");
        }

        EbookOptions ebook =
                EbookOptions.defaults()
                        .chapters(detectChapters)
                        .device(
                                targetDevice == TargetDevice.KINDLE_EINK_TEXT
                                        ? EbookOptions.Device.KINDLE
                                        : EbookOptions.Device.TABLET);
        return officeConversionService.convert(
                inputFile,
                outputFormat.getExtension(),
                MediaType.valueOf(outputFormat.getMediaType()),
                officeConversionService.settings().ebook(ebook));
    }
}
