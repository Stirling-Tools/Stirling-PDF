package stirling.software.SPDF.controller.api;

import java.io.File;
import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

import org.apache.pdfbox.io.IOUtils;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.MultiFileResponse;
import stirling.software.SPDF.model.api.SplitPagesRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.GeneralApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolArity;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.CloseableScope;
import stirling.software.common.util.FileBackedMultipartFile;
import stirling.software.common.util.FormUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.PdfIOUtils;
import stirling.software.common.util.StreamingZipWriter;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.exception.JPDFiumException;

@GeneralApi
@Slf4j
@RequiredArgsConstructor
public class SplitPDFController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/split-pages",
            resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @MultiFileResponse
    @ToolIO(produces = ToolFormat.PDF, arity = ToolArity.SIMO)
    @Operation(
            summary = "Split a PDF file into separate documents",
            description =
                    "This endpoint splits a given PDF file into separate documents based on the"
                            + " specified page numbers or ranges. Users can specify pages using individual"
                            + " numbers, ranges, or 'all' for every page.")
    public ResponseEntity<Resource> splitPdf(@ModelAttribute SplitPagesRequest request)
            throws IOException {

        MultipartFile file = request.getFileInput();
        try (CloseableScope scope = new CloseableScope()) {
            File sourceFile;
            if (file instanceof FileBackedMultipartFile backed) {
                sourceFile = backed.getPath().toFile();
            } else {
                TempFile ownedTempFile = scope.own(new TempFile(tempFileManager, ".pdf"));
                sourceFile = ownedTempFile.getFile();
                file.transferTo(sourceFile.getAbsoluteFile());
            }

            PDDocument loadedDoc = scope.own(pdfDocumentFactory.load(sourceFile, true));
            int totalPages = loadedDoc.getNumberOfPages();
            List<Integer> pageNumbers =
                    request.getPageNumbersList(loadedDoc, false).stream().sorted().toList();
            boolean hasForm = loadedDoc.getDocumentCatalog().getAcroForm(null) != null;
            boolean fastStreamEligible =
                    !hasForm && PdfIOUtils.isEligibleForFastPageTransfer(loadedDoc);

            if (!pageNumbers.contains(totalPages - 1)) {
                pageNumbers = new ArrayList<>(pageNumbers);
                pageNumbers.add(totalPages - 1);
            }
            final List<Integer> splitPages = pageNumbers;

            log.debug(
                    "Splitting PDF into pages: {}",
                    splitPages.stream().map(String::valueOf).collect(Collectors.joining(",")));

            String baseFilename = GeneralUtils.removeExtension(file.getOriginalFilename());
            String zipFilename =
                    GeneralUtils.generateFilename(file.getOriginalFilename(), "_split.zip");

            if (fastStreamEligible) {
                return WebResponseUtils.streamingFileToWebResponse(
                        zipFilename,
                        MediaType.APPLICATION_OCTET_STREAM,
                        out -> {
                            try (StreamingZipWriter zipOut = new StreamingZipWriter(out)) {
                                writeSplitsStreaming(loadedDoc, splitPages, baseFilename, zipOut);
                            }
                        },
                        scope.release());
            }

            loadedDoc.close();
            final boolean form = hasForm;
            return WebResponseUtils.streamingFileToWebResponse(
                    zipFilename,
                    MediaType.APPLICATION_OCTET_STREAM,
                    out -> {
                        try (StreamingZipWriter zipOut = new StreamingZipWriter(out)) {
                            if (form) {
                                writeSplitsViaPdfBox(sourceFile, splitPages, baseFilename, zipOut);
                            } else {
                                writeSplitsViaJpdfium(sourceFile, splitPages, baseFilename, zipOut);
                            }
                        }
                    },
                    scope.releaseExcluding(loadedDoc));
        }
    }

    /**
     * Streams each disjoint page range straight from {@code sourceDoc} into the ZIP response with
     * zero intermediate PDF temp files and parallel Flate compression of raw streams.
     */
    private void writeSplitsStreaming(
            PDDocument sourceDoc,
            List<Integer> pageNumbers,
            String baseFilename,
            StreamingZipWriter zipOut)
            throws IOException {
        float version = Math.max(1.5f, sourceDoc.getVersion());
        int previousPageNumber = 0;
        for (int splitIndex = 0; splitIndex < pageNumbers.size(); splitIndex++) {
            int splitPoint = pageNumbers.get(splitIndex);
            try (PDDocument rangeDoc = new PDDocument(IOUtils.createMemoryOnlyStreamCache())) {
                rangeDoc.setVersion(version);
                for (int p = previousPageNumber; p <= splitPoint; p++) {
                    PDPage page = sourceDoc.getPage(p);
                    PdfIOUtils.materializeInheritedPageAttributes(page);
                    rangeDoc.addPage(page);
                }
                zipOut.writeCompressedPdf(baseFilename + "_" + (splitIndex + 1) + ".pdf", rangeDoc);
            }
            previousPageNumber = splitPoint + 1;
        }
    }

    private void writeSplitsViaJpdfium(
            File source, List<Integer> pageNumbers, String baseFilename, StreamingZipWriter zipOut)
            throws IOException {
        try (PdfDocument sourceDoc = PdfDocument.open(source.toPath())) {
            if (sourceDoc.bookmarks().isEmpty()
                    && writeSplitsViaBatchExtract(sourceDoc, pageNumbers, baseFilename, zipOut)) {
                return;
            }
            try (TempFile splitTemp = new TempFile(tempFileManager, ".pdf")) {
                int previousPageNumber = 0;
                for (int splitIndex = 0; splitIndex < pageNumbers.size(); splitIndex++) {
                    int splitPoint = pageNumbers.get(splitIndex);
                    PageRangeExtractor.extractToFile(
                            sourceDoc, previousPageNumber, splitPoint, splitTemp.getPath());
                    zipOut.writeAdaptiveFile(
                            baseFilename + "_" + (splitIndex + 1) + ".pdf", splitTemp.getPath());
                    previousPageNumber = splitPoint + 1;
                }
            }
        }
    }

    private boolean writeSplitsViaBatchExtract(
            PdfDocument sourceDoc,
            List<Integer> pageNumbers,
            String baseFilename,
            StreamingZipWriter zipOut)
            throws IOException {
        List<int[]> ranges = new ArrayList<>(pageNumbers.size());
        int previousPageNumber = 0;
        for (int splitPoint : pageNumbers) {
            ranges.add(new int[] {previousPageNumber, splitPoint});
            previousPageNumber = splitPoint + 1;
        }
        List<TempFile> outputs = new ArrayList<>(ranges.size());
        List<Path> outputPaths = new ArrayList<>(ranges.size());
        try {
            for (int i = 0; i < ranges.size(); i++) {
                TempFile output = new TempFile(tempFileManager, ".pdf");
                outputs.add(output);
                outputPaths.add(output.getPath());
            }
            try {
                PageRangeExtractor.extractRangesToFiles(sourceDoc, ranges, outputPaths);
            } catch (IOException | JPDFiumException e) {
                log.debug("Batch page extraction failed; falling back to per-range extraction", e);
                return false;
            }
            for (int splitIndex = 0; splitIndex < outputPaths.size(); splitIndex++) {
                zipOut.writeAdaptiveFile(
                        baseFilename + "_" + (splitIndex + 1) + ".pdf",
                        outputPaths.get(splitIndex));
            }
            return true;
        } finally {
            for (TempFile output : outputs) {
                output.close();
            }
        }
    }

    private void writeSplitsViaPdfBox(
            File source, List<Integer> pageNumbers, String baseFilename, StreamingZipWriter zipOut)
            throws IOException {
        int previousPageNumber = 0;
        for (int splitIndex = 0; splitIndex < pageNumbers.size(); splitIndex++) {
            int splitPoint = pageNumbers.get(splitIndex);
            Set<Integer> keep = new HashSet<>();
            for (int i = previousPageNumber; i <= splitPoint; i++) {
                keep.add(i);
            }
            previousPageNumber = splitPoint + 1;

            try (PDDocument splitDoc = pdfDocumentFactory.load(source)) {
                for (int p = splitDoc.getNumberOfPages() - 1; p >= 0; p--) {
                    if (!keep.contains(p)) {
                        splitDoc.removePage(p);
                    }
                }
                FormUtils.pruneOrphanedFormFields(splitDoc);
                zipOut.writeCompressedPdf(baseFilename + "_" + (splitIndex + 1) + ".pdf", splitDoc);
            }
        }
    }
}
