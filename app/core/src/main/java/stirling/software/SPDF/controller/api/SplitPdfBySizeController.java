package stirling.software.SPDF.controller.api;

import java.io.File;
import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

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
import stirling.software.SPDF.model.api.general.SplitPdfBySizeOrCountRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.GeneralApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolArity;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.CloseableScope;
import stirling.software.common.util.ExceptionUtils;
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
public class SplitPdfBySizeController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    @AutoJobPostMapping(
            value = "/split-by-size-or-count",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @MultiFileResponse
    @ToolIO(produces = ToolFormat.PDF, arity = ToolArity.SIMO)
    @Operation(
            summary = "Auto split PDF pages into separate documents based on size or count",
            description =
                    "split PDF into multiple paged documents based on size/count, ie if 20 pages"
                            + " and split into 5, it does 5 documents each 4 pages\r\n if 10MB and each page"
                            + " is 1MB and you enter 2MB then 5 docs each 2MB (rounded so that it accepts"
                            + " 1.9MB but not 2.1MB)")
    public ResponseEntity<Resource> autoSplitPdf(
            @ModelAttribute SplitPdfBySizeOrCountRequest request) throws Exception {

        int splitType = request.getSplitType();
        if (splitType == 1 || splitType == 2) {
            requirePositiveCount(request.getSplitValue());
        } else if (splitType != 0) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalidArgument", "Invalid argument: {0}", "split type: " + splitType);
        }

        MultipartFile file = request.getFileInput();
        String filename = GeneralUtils.generateFilename(file.getOriginalFilename(), "");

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
            boolean hasForm = loadedDoc.getDocumentCatalog().getAcroForm(null) != null;
            boolean fastStreamEligible =
                    splitType != 0
                            && !hasForm
                            && PdfIOUtils.isEligibleForFastPageTransfer(loadedDoc);

            if (fastStreamEligible) {
                int totalPages = loadedDoc.getNumberOfPages();
                List<int[]> ranges =
                        splitType == 1
                                ? computePageCountRanges(
                                        totalPages, requirePositiveCount(request.getSplitValue()))
                                : computeDocCountRanges(
                                        totalPages, requirePositiveCount(request.getSplitValue()));
                return WebResponseUtils.streamingFileToWebResponse(
                        filename + ".zip",
                        MediaType.APPLICATION_OCTET_STREAM,
                        out -> {
                            try (StreamingZipWriter zipOut = new StreamingZipWriter(out)) {
                                writeRangesStreaming(loadedDoc, ranges, filename, zipOut);
                            }
                        },
                        scope.release());
            }

            loadedDoc.close();

            // Pre-validate size split inputs eagerly so invalid arguments return 400 before
            // streaming begins.
            if (splitType == 0) {
                GeneralUtils.convertSizeToBytes(request.getSplitValue());
            }

            return WebResponseUtils.streamingFileToWebResponse(
                    filename + ".zip",
                    MediaType.APPLICATION_OCTET_STREAM,
                    out -> {
                        try (StreamingZipWriter zipOut = new StreamingZipWriter(out);
                                PdfDocument sourceDocument =
                                        PdfDocument.open(sourceFile.toPath())) {
                            List<int[]> ranges = computeRanges(request, sourceDocument);
                            if (!hasForm
                                    && sourceDocument.bookmarks().isEmpty()
                                    && writeRangesViaBatchExtract(
                                            sourceDocument, ranges, filename, zipOut)) {
                                return;
                            }
                            int fileIndex = 1;
                            for (int[] range : ranges) {
                                if (range.length == 0) {
                                    continue;
                                }
                                writeRange(
                                        sourceDocument,
                                        sourceFile,
                                        range,
                                        zipOut,
                                        filename,
                                        fileIndex++,
                                        hasForm);
                            }
                        }
                    },
                    scope.releaseExcluding(loadedDoc));
        } catch (Exception e) {
            ExceptionUtils.logException("PDF splitting process", e);
            throw e;
        }
    }

    private void writeRangesStreaming(
            PDDocument sourceDoc,
            List<int[]> ranges,
            String baseFilename,
            StreamingZipWriter zipOut)
            throws IOException {
        float version = Math.max(1.5f, sourceDoc.getVersion());
        int fileIndex = 1;
        for (int[] range : ranges) {
            if (range.length == 0) {
                continue;
            }
            try (PDDocument rangeDoc = new PDDocument(IOUtils.createMemoryOnlyStreamCache())) {
                rangeDoc.setVersion(version);
                for (int p : range) {
                    PDPage page = sourceDoc.getPage(p);
                    PdfIOUtils.materializeInheritedPageAttributes(page);
                    rangeDoc.addPage(page);
                }
                zipOut.writeCompressedPdf(baseFilename + "_" + (fileIndex++) + ".pdf", rangeDoc);
            }
        }
    }

    private boolean writeRangesViaBatchExtract(
            PdfDocument sourceDoc,
            List<int[]> ranges,
            String baseFilename,
            StreamingZipWriter zipOut)
            throws IOException {
        List<int[]> bounds = new ArrayList<>(ranges.size());
        for (int[] range : ranges) {
            if (range.length > 0) {
                bounds.add(new int[] {range[0], range[range.length - 1]});
            }
        }
        if (bounds.isEmpty()) {
            return true;
        }
        List<TempFile> outputs = new ArrayList<>(bounds.size());
        List<Path> outputPaths = new ArrayList<>(bounds.size());
        try {
            for (int i = 0; i < bounds.size(); i++) {
                TempFile output = new TempFile(tempFileManager, ".pdf");
                outputs.add(output);
                outputPaths.add(output.getPath());
            }
            try {
                PageRangeExtractor.extractRangesToFiles(sourceDoc, bounds, outputPaths);
            } catch (IOException | JPDFiumException e) {
                log.debug("Batch split extraction failed; falling back to per-range extraction", e);
                return false;
            }
            for (int i = 0; i < outputPaths.size(); i++) {
                zipOut.writeAdaptiveFile(baseFilename + "_" + (i + 1) + ".pdf", outputPaths.get(i));
            }
            return true;
        } finally {
            for (TempFile output : outputs) {
                output.close();
            }
        }
    }

    private static int requirePositiveCount(String value) {
        try {
            int count = Integer.parseInt(value);
            if (count > 0) return count;
        } catch (NumberFormatException ignored) {
        }
        throw ExceptionUtils.createIllegalArgumentException(
                ExceptionUtils.ErrorCode.INVALID_ARGUMENT,
                "splitValue",
                "must be a positive integer for page-count or document-count splitting");
    }

    private List<int[]> computeRanges(SplitPdfBySizeOrCountRequest request, PdfDocument sourceDoc)
            throws IOException {
        int type = request.getSplitType();
        String value = request.getSplitValue();
        if (type == 0) {
            return computeSizeRanges(sourceDoc, GeneralUtils.convertSizeToBytes(value));
        } else if (type == 1) {
            return computePageCountRanges(sourceDoc.pageCount(), requirePositiveCount(value));
        } else if (type == 2) {
            return computeDocCountRanges(sourceDoc.pageCount(), requirePositiveCount(value));
        }
        throw ExceptionUtils.createIllegalArgumentException(
                "error.invalidArgument", "Invalid argument: {0}", "split type: " + type);
    }

    private void writeRange(
            PdfDocument sourceDoc,
            File sourceFile,
            int[] range,
            StreamingZipWriter zipOut,
            String baseFilename,
            int fileIndex,
            boolean hasForm)
            throws IOException {
        if (hasForm) {
            writeRangeViaPdfBox(sourceFile, range, zipOut, baseFilename, fileIndex);
        } else {
            try (TempFile splitTemp = new TempFile(tempFileManager, ".pdf")) {
                extractRangeToFile(sourceDoc, range, splitTemp.getPath());
                zipOut.writeAdaptiveFile(
                        baseFilename + "_" + fileIndex + ".pdf", splitTemp.getPath());
            }
        }
    }

    private void writeRangeViaPdfBox(
            File sourceFile,
            int[] range,
            StreamingZipWriter zipOut,
            String baseFilename,
            int fileIndex)
            throws IOException {
        Set<Integer> keep = new HashSet<>();
        for (int p : range) {
            keep.add(p);
        }
        try (PDDocument doc = pdfDocumentFactory.load(sourceFile)) {
            for (int i = doc.getNumberOfPages() - 1; i >= 0; i--) {
                if (!keep.contains(i)) {
                    doc.removePage(i);
                }
            }
            FormUtils.pruneOrphanedFormFields(doc);
            zipOut.writeCompressedPdf(baseFilename + "_" + fileIndex + ".pdf", doc);
        }
    }

    private void extractRangeToFile(PdfDocument sourceDoc, int[] range, Path outputPath)
            throws IOException {
        int from = range[0];
        int to = range[range.length - 1];
        PageRangeExtractor.extractToFile(sourceDoc, from, to, outputPath);
    }

    /** Returns contiguous page-index ranges fitting within {@code maxBytes}. */
    private List<int[]> computeSizeRanges(PdfDocument sourceDoc, long maxBytes) throws IOException {
        List<int[]> ranges = new ArrayList<>();
        int totalPages = sourceDoc.pageCount();
        int baseCheckFrequency = 5;
        int rangeStart = 0;
        int rangeEnd = -1;
        try (TempFile probe = new TempFile(tempFileManager, ".pdf")) {
            File probeFile = probe.getFile();
            for (int pageIndex = 0; pageIndex < totalPages; pageIndex++) {
                rangeEnd = pageIndex;
                int pageAdded = rangeEnd - rangeStart + 1;
                boolean shouldCheckSize =
                        (pageAdded % baseCheckFrequency == 0)
                                || (pageIndex == totalPages - 1)
                                || (pageAdded >= 20);
                if (!shouldCheckSize) {
                    continue;
                }
                long actualSize = saveRange(sourceDoc, rangeStart, rangeEnd, probeFile);

                if (actualSize > maxBytes) {
                    if (pageAdded > 1) {
                        rangeEnd = pageIndex - 1;
                        pageIndex--;
                    }
                    ranges.add(buildRange(rangeStart, rangeEnd));
                    rangeStart = rangeEnd + 1;
                    rangeEnd = rangeStart - 1;
                } else if (pageIndex < totalPages - 1 && actualSize < maxBytes * 0.75) {
                    int extra =
                            lookAheadFit(
                                    sourceDoc,
                                    rangeStart,
                                    pageIndex,
                                    maxBytes,
                                    totalPages,
                                    probeFile);
                    pageIndex += extra;
                    rangeEnd = pageIndex;
                }
            }
        }
        if (rangeEnd >= rangeStart) {
            ranges.add(buildRange(rangeStart, rangeEnd));
        }
        return ranges;
    }

    private long saveRange(PdfDocument sourceDoc, int from, int to, File output)
            throws IOException {
        extractRangeToFile(sourceDoc, buildRange(from, to), output.toPath());
        return output.length();
    }

    private int lookAheadFit(
            PdfDocument sourceDoc,
            int rangeStart,
            int currentEnd,
            long maxBytes,
            int totalPages,
            File probeFile)
            throws IOException {
        int pagesToLookAhead = Math.min(5, totalPages - currentEnd - 1);
        int extra = 0;
        for (int i = 0; i < pagesToLookAhead; i++) {
            int trialEnd = currentEnd + 1 + i;
            long size = saveRange(sourceDoc, rangeStart, trialEnd, probeFile);
            if (size > maxBytes) {
                break;
            }
            extra++;
        }
        return extra;
    }

    private List<int[]> computePageCountRanges(int totalPages, int pageCount) {
        if (pageCount <= 0) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalidArgument", "Invalid argument: {0}", "page count: " + pageCount);
        }
        List<int[]> ranges = new ArrayList<>();
        int start = 0;
        while (start < totalPages) {
            int end = Math.min(start + pageCount - 1, totalPages - 1);
            ranges.add(buildRange(start, end));
            start = end + 1;
        }
        return ranges;
    }

    private List<int[]> computeDocCountRanges(int totalPages, int documentCount) {
        if (documentCount <= 0) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalidArgument",
                    "Invalid argument: {0}",
                    "document count: " + documentCount);
        }
        int pagesPerDocument = totalPages / documentCount;
        int extraPages = totalPages % documentCount;
        List<int[]> ranges = new ArrayList<>();
        int cursor = 0;
        for (int i = 0; i < documentCount; i++) {
            int pagesToAdd = pagesPerDocument + (i < extraPages ? 1 : 0);
            if (pagesToAdd == 0) {
                continue;
            }
            int end = cursor + pagesToAdd - 1;
            ranges.add(buildRange(cursor, end));
            cursor = end + 1;
        }
        return ranges;
    }

    private static int[] buildRange(int start, int end) {
        int[] range = new int[end - start + 1];
        for (int i = 0; i < range.length; i++) {
            range[i] = start + i;
        }
        return range;
    }
}
