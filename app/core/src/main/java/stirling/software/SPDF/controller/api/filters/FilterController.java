package stirling.software.SPDF.controller.api.filters;

import java.io.IOException;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.media.Content;
import org.eclipse.microprofile.openapi.annotations.responses.APIResponse;
import org.eclipse.microprofile.openapi.annotations.responses.APIResponses;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import io.github.pixee.security.Filenames;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.SPDF.model.api.PDFComparisonAndCount;
import stirling.software.SPDF.model.api.PDFWithPageNums;
import stirling.software.SPDF.model.api.filter.ContainsTextRequest;
import stirling.software.SPDF.model.api.filter.FileSizeRequest;
import stirling.software.SPDF.model.api.filter.PageRotationRequest;
import stirling.software.SPDF.model.api.filter.PageSizeRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.Resource;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.PdfUtils;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/filter")
@Tag(
        name = "Filter",
        description =
                """
                Check basic properties of PDFs before you process them: page count, file size, page size/rotation, and whether they contain text or images.
                Use these endpoints as a "pre-check" step to decide what to do with a file next.

                Typical uses:
                • Reject files that are too big or too small
                • Detect image-only PDFs that should go through OCR
                • Ensure a document has enough pages before it enters a workflow
                • Check orientation of pages before printing or merging
                """)
@RequiredArgsConstructor
public class FilterController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    @POST
    @Path("/filter-contains-text")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(summary = "Checks if a PDF contains set text, returns true if does")
    @APIResponses({
        @APIResponse(
                responseCode = "200",
                description = "PDF passed filter",
                content = @Content(mediaType = MediaType.APPLICATION_PDF_VALUE)),
        @APIResponse(
                responseCode = "204",
                description = "PDF did not pass filter",
                content = @Content())
    })
    public ResponseEntity<Resource> containsText(@BeanParam ContainsTextRequest request)
            throws IOException, InterruptedException {
        MultipartFile inputFile = request.getFileInput();
        String text = request.getText();
        String pageNumber = request.getPageNumbers();

        try (PDDocument pdfDocument = pdfDocumentFactory.load(inputFile)) {
            if (PdfUtils.hasText(pdfDocument, pageNumber, text)) {
                return WebResponseUtils.pdfDocToWebResponse(
                        pdfDocument,
                        Filenames.toSimpleFileName(inputFile.getOriginalFilename()),
                        tempFileManager);
            }
        }
        return ResponseEntity.noContent().build();
    }

    @POST
    @Path("/filter-contains-image")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(summary = "Checks if a PDF contains an image")
    @APIResponses({
        @APIResponse(
                responseCode = "200",
                description = "PDF passed filter",
                content = @Content(mediaType = MediaType.APPLICATION_PDF_VALUE)),
        @APIResponse(
                responseCode = "204",
                description = "PDF did not pass filter",
                content = @Content())
    })
    public ResponseEntity<Resource> containsImage(@BeanParam PDFWithPageNums request)
            throws IOException, InterruptedException {
        MultipartFile inputFile = request.getFileInput();
        String pageNumber = request.getPageNumbers();

        try (PDDocument pdfDocument = pdfDocumentFactory.load(inputFile)) {
            if (PdfUtils.hasImages(pdfDocument, pageNumber)) {
                return WebResponseUtils.pdfDocToWebResponse(
                        pdfDocument,
                        Filenames.toSimpleFileName(inputFile.getOriginalFilename()),
                        tempFileManager);
            }
        }
        return ResponseEntity.noContent().build();
    }

    @POST
    @Path("/filter-page-count")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(summary = "Checks if a PDF is greater, less or equal to a setPageCount")
    @APIResponses({
        @APIResponse(
                responseCode = "200",
                description = "PDF passed filter",
                content = @Content(mediaType = MediaType.APPLICATION_PDF_VALUE)),
        @APIResponse(
                responseCode = "204",
                description = "PDF did not pass filter",
                content = @Content())
    })
    public ResponseEntity<byte[]> pageCount(@BeanParam PDFComparisonAndCount request)
            throws IOException, InterruptedException {
        MultipartFile inputFile = request.getFileInput();
        int pageCount = request.getPageCount();
        String comparator = request.getComparator();

        boolean valid;
        try (PDDocument document = pdfDocumentFactory.load(inputFile)) {
            int actualPageCount = document.getNumberOfPages();
            valid = compare(actualPageCount, pageCount, comparator);
        }

        return valid
                ? WebResponseUtils.multiPartFileToWebResponse(inputFile)
                : ResponseEntity.noContent().build();
    }

    @POST
    @Path("/filter-page-size")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(summary = "Checks if a PDF is of a certain size")
    @APIResponses({
        @APIResponse(
                responseCode = "200",
                description = "PDF passed filter",
                content = @Content(mediaType = MediaType.APPLICATION_PDF_VALUE)),
        @APIResponse(
                responseCode = "204",
                description = "PDF did not pass filter",
                content = @Content())
    })
    public ResponseEntity<byte[]> pageSize(@BeanParam PageSizeRequest request)
            throws IOException, InterruptedException {
        MultipartFile inputFile = request.getFileInput();
        String standardPageSize = request.getStandardPageSize();
        String comparator = request.getComparator();

        final boolean valid;
        try (PDDocument document = pdfDocumentFactory.load(inputFile)) {
            PDPage firstPage = document.getPage(0);
            PDRectangle actualPageSize = firstPage.getMediaBox();

            float actualArea = actualPageSize.getWidth() * actualPageSize.getHeight();
            PDRectangle standardSize = PdfUtils.textToPageSize(standardPageSize);
            float standardArea = standardSize.getWidth() * standardSize.getHeight();

            valid = compare(actualArea, standardArea, comparator);
        }

        return valid
                ? WebResponseUtils.multiPartFileToWebResponse(inputFile)
                : ResponseEntity.noContent().build();
    }

    @POST
    @Path("/filter-file-size")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(summary = "Checks if a PDF is a set file size")
    @APIResponses({
        @APIResponse(
                responseCode = "200",
                description = "PDF passed filter",
                content = @Content(mediaType = MediaType.APPLICATION_PDF_VALUE)),
        @APIResponse(
                responseCode = "204",
                description = "PDF did not pass filter",
                content = @Content())
    })
    public ResponseEntity<byte[]> fileSize(@BeanParam FileSizeRequest request)
            throws IOException, InterruptedException {
        MultipartFile inputFile = request.getFileInput();
        long fileSize = request.getFileSize();
        String comparator = request.getComparator();

        long actualFileSize = inputFile.getSize();
        boolean valid = compare(actualFileSize, fileSize, comparator);

        return valid
                ? WebResponseUtils.multiPartFileToWebResponse(inputFile)
                : ResponseEntity.noContent().build();
    }

    @POST
    @Path("/filter-page-rotation")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(summary = "Checks if a PDF is of a certain rotation")
    @APIResponses({
        @APIResponse(
                responseCode = "200",
                description = "PDF passed filter",
                content = @Content(mediaType = MediaType.APPLICATION_PDF_VALUE)),
        @APIResponse(
                responseCode = "204",
                description = "PDF did not pass filter",
                content = @Content())
    })
    public ResponseEntity<byte[]> pageRotation(@BeanParam PageRotationRequest request)
            throws IOException, InterruptedException {
        MultipartFile inputFile = request.getFileInput();
        int rotation = request.getRotation();
        String comparator = request.getComparator();

        boolean valid;
        try (PDDocument document = pdfDocumentFactory.load(inputFile)) {
            PDPage firstPage = document.getPage(0);
            int actualRotation = firstPage.getRotation();
            valid = compare(actualRotation, rotation, comparator);
        }

        return valid
                ? WebResponseUtils.multiPartFileToWebResponse(inputFile)
                : ResponseEntity.noContent().build();
    }

    /**
     * Compares two values based on the provided comparator.
     *
     * @param <T> The type of the values being compared.
     * @param actual The actual value.
     * @param expected The expected value.
     * @param comparator The comparator to use (e.g., "Greater", "Less", "Equal").
     * @return True if the comparison is valid, false otherwise.
     */
    private static <T extends Comparable<T>> boolean compare(
            T actual, T expected, String comparator) {
        return switch (comparator) {
            case "Greater" -> actual.compareTo(expected) > 0;
            case "Equal" -> actual.compareTo(expected) == 0;
            case "Less" -> actual.compareTo(expected) < 0;
            default ->
                    throw ExceptionUtils.createInvalidArgumentException("comparator", comparator);
        };
    }
}
