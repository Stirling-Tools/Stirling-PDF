package stirling.software.SPDF.controller.api.converters;

import static java.nio.charset.StandardCharsets.UTF_8;

import java.io.IOException;
import java.nio.file.Files;
import java.util.Set;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.SPDF.config.EndpointConfiguration;
import stirling.software.SPDF.model.api.converters.PdfToPresentationRequest;
import stirling.software.SPDF.model.api.converters.PdfToTextOrRTFRequest;
import stirling.software.SPDF.model.api.converters.PdfToWordRequest;
import stirling.software.SPDF.service.OfficeConversionService;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.Resource;
import stirling.software.common.model.api.PDFFile;
import stirling.software.common.model.tool.ToolArity;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.model.tool.ToolIOCase;
import stirling.software.common.model.tool.ToolIOWhen;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ResponseStatusException;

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
public class ConvertPDFToOffice {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;
    private final OfficeConversionService officeConversionService;
    private final EndpointConfiguration endpointConfiguration;

    @POST
    @Path("/pdf/presentation")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @ToolIO(produces = ToolFormat.PPT)
    @Operation(
            summary = "Convert PDF to Presentation format",
            description = "This endpoint converts a given PDF file to a Presentation format.")
    public ResponseEntity<Resource> processPdfToPresentation(
            @BeanParam PdfToPresentationRequest request) throws IOException {
        MultipartFile inputFile = request.getFileInput();
        String outputFormat = request.getOutputFormat();
        return convert(
                inputFile,
                outputFormat,
                Set.of("ppt", "pptx", "odp"),
                MediaType.APPLICATION_OCTET_STREAM);
    }

    @POST
    @Path("/pdf/text")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @ToolIO(
            produces = ToolFormat.TEXT,
            cases =
                    @ToolIOCase(
                            when = @ToolIOWhen(param = "outputFormat", matches = "rtf"),
                            produces = ToolFormat.WORD,
                            arity = ToolArity.SISO))
    @Operation(
            summary = "Convert PDF to Text or RTF format",
            description = "This endpoint converts a given PDF file to Text or RTF format.")
    public ResponseEntity<Resource> processPdfToRTForTXT(@BeanParam PdfToTextOrRTFRequest request)
            throws IOException {
        MultipartFile inputFile = request.getFileInput();
        String outputFormat = request.getOutputFormat();
        boolean plainText = "txt".equals(outputFormat);
        // The interceptor only sees pdf-to-text; RTF has its own key, which removal must honour.
        // Other formats are left to the 400 below.
        if ("rtf".equals(outputFormat) && !endpointConfiguration.isEndpointEnabled("pdf-to-rtf")) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "This endpoint is disabled");
        }
        if (plainText) {
            String fileName =
                    GeneralUtils.generateFilename(inputFile.getOriginalFilename(), ".txt");
            TempFile finalOut = tempFileManager.createManagedTempFile(".txt");
            try (PDDocument document = pdfDocumentFactory.load(inputFile)) {
                PDFTextStripper stripper = new PDFTextStripper();
                Files.writeString(finalOut.getPath(), stripper.getText(document), UTF_8);
            } catch (Exception e) {
                finalOut.close();
                throw e;
            }
            return WebResponseUtils.fileToWebResponse(finalOut, fileName, MediaType.TEXT_PLAIN);
        }
        return convert(inputFile, outputFormat, Set.of("rtf"), MediaType.APPLICATION_OCTET_STREAM);
    }

    @POST
    @Path("/pdf/word")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @ToolIO(produces = ToolFormat.WORD)
    @Operation(
            summary = "Convert PDF to Word document",
            description = "This endpoint converts a given PDF file to a Word document format.")
    public ResponseEntity<Resource> processPdfToWord(@BeanParam PdfToWordRequest request)
            throws IOException {
        MultipartFile inputFile = request.getFileInput();
        String outputFormat = request.getOutputFormat();
        if ("doc".equalsIgnoreCase(outputFormat)) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.docOutputUnsupported",
                    "PDF to .doc is no longer supported; use docx or odt");
        }
        return convert(
                inputFile, outputFormat, Set.of("docx", "odt"), MediaType.APPLICATION_OCTET_STREAM);
    }

    @POST
    @Path("/pdf/xml")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @ToolIO(produces = ToolFormat.XML)
    @Operation(
            summary = "Convert PDF to XML",
            description = "This endpoint converts a PDF file to an XML file.")
    public ResponseEntity<Resource> processPdfToXML(@BeanParam PDFFile file) throws Exception {
        MultipartFile inputFile = file.getFileInput();
        return convert(inputFile, "xml", Set.of("xml"), MediaType.APPLICATION_XML);
    }

    private ResponseEntity<Resource> convert(
            MultipartFile input, String format, Set<String> formats, MediaType type)
            throws IOException {
        boolean pdf = MediaType.APPLICATION_PDF_VALUE.equals(input.getContentType());
        if (format == null || !formats.contains(format) || !pdf) {
            return ResponseEntity.badRequest().build();
        }
        TempFile out = tempFileManager.createManagedTempFile("." + format);
        try (PDDocument document = pdfDocumentFactory.load(input)) {
            officeConversionService.convert(
                    document, out.getPath(), format, officeConversionService.settings());
        } catch (Exception e) {
            out.close();
            throw e;
        }
        String fileName = GeneralUtils.generateFilename(input.getOriginalFilename(), "." + format);
        return WebResponseUtils.fileToWebResponse(out, fileName, type);
    }
}
