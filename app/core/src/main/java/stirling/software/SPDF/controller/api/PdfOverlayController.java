package stirling.software.SPDF.controller.api;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.multipdf.Overlay;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.api.general.OverlayPdfsRequest;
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
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.PdfIOUtils;
import stirling.software.common.util.WebResponseUtils;

@GeneralApi
@RequiredArgsConstructor
public class PdfOverlayController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;

    @AutoJobPostMapping(
            value = "/overlay-pdfs",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF, arity = ToolArity.MISO)
    @Operation(
            summary = "Overlay PDF files in various modes",
            description =
                    "Overlay PDF files onto a base PDF with different modes: Sequential,"
                            + " Interleaved, or Fixed Repeat.")
    public ResponseEntity<Resource> overlayPdfs(@ModelAttribute OverlayPdfsRequest request)
            throws IOException {
        MultipartFile baseFile = request.getFileInput();
        int overlayPos = request.getOverlayPosition();

        MultipartFile[] overlayFiles = request.getOverlayFiles();
        validateOverlayFiles(overlayFiles);
        File[] overlayPdfFiles = new File[overlayFiles.length];
        List<File> tempFiles = new ArrayList<>();

        try (CloseableScope scope = new CloseableScope()) {
            for (int i = 0; i < overlayFiles.length; i++) {
                if (overlayFiles[i] instanceof FileBackedMultipartFile backed) {
                    overlayPdfFiles[i] = backed.getPath().toFile();
                } else {
                    File copied = GeneralUtils.multipartToFile(overlayFiles[i]);
                    overlayPdfFiles[i] = copied;
                    scope.onClose(() -> Files.deleteIfExists(copied.toPath()));
                }
            }

            scope.onClose(
                    () -> {
                        for (File f : tempFiles) {
                            if (f != null) {
                                Files.deleteIfExists(f.toPath());
                            }
                        }
                    });

            String mode = request.getOverlayMode();
            int[] counts = request.getCounts();

            PDDocument basePdf = scope.own(pdfDocumentFactory.load(baseFile));
            Overlay overlay = scope.own(new Overlay());
            Map<Integer, String> overlayGuide =
                    prepareOverlayGuide(
                            basePdf.getNumberOfPages(), overlayPdfFiles, mode, counts, tempFiles);

            overlay.setInputPDF(basePdf);
            if (overlayPos == 0) {
                overlay.setOverlayPosition(Overlay.Position.FOREGROUND);
            } else {
                overlay.setOverlayPosition(Overlay.Position.BACKGROUND);
            }

            PDDocument resultDoc = scope.own(overlay.overlay(overlayGuide));
            String outputFilename =
                    GeneralUtils.generateFilename(baseFile.getOriginalFilename(), ".pdf");

            return WebResponseUtils.streamingPdfToWebResponse(
                    resultDoc, outputFilename, null, scope.releaseExcluding(resultDoc));
        }
    }

    // Both fields are declared required, but @ModelAttribute binding leaves them null when the
    // caller omits them, which would otherwise surface as a 500 instead of a 400.
    private void validateOverlayFiles(MultipartFile[] overlayFiles) {
        if (overlayFiles == null || overlayFiles.length == 0) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.overlayFilesRequired", "At least one overlay file is required");
        }
        for (MultipartFile overlayFile : overlayFiles) {
            if (overlayFile == null || overlayFile.isEmpty()) {
                throw ExceptionUtils.createIllegalArgumentException(
                        "error.overlayFileEmpty", "Overlay files must not be empty");
            }
        }
    }

    private Map<Integer, String> prepareOverlayGuide(
            int basePageCount, File[] overlayFiles, String mode, int[] counts, List<File> tempFiles)
            throws IOException {
        Map<Integer, String> overlayGuide = new HashMap<>();
        if (mode == null) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalidFormat", "Invalid {0} format: {1}", "overlay mode", "null");
        }
        switch (mode) {
            case "SequentialOverlay":
                sequentialOverlay(overlayGuide, overlayFiles, basePageCount, tempFiles);
                break;
            case "InterleavedOverlay":
                interleavedOverlay(overlayGuide, overlayFiles, basePageCount);
                break;
            case "FixedRepeatOverlay":
                fixedRepeatOverlay(overlayGuide, overlayFiles, counts, basePageCount);
                break;
            default:
                throw ExceptionUtils.createIllegalArgumentException(
                        "error.invalidFormat", "Invalid {0} format: {1}", "overlay mode", mode);
        }
        return overlayGuide;
    }

    private void sequentialOverlay(
            Map<Integer, String> overlayGuide,
            File[] overlayFiles,
            int basePageCount,
            List<File> tempFiles)
            throws IOException {
        // Load each overlay PDF at most once and cache extracted single-page paths so repeating
        // overlays reuse one file instead of reloading and writing N copies to disk.
        int[] pageCounts = new int[overlayFiles.length];
        String[][] cachedPaths = new String[overlayFiles.length][];
        for (int i = 0; i < overlayFiles.length; i++) {
            try (PDDocument overlayPdf = Loader.loadPDF(overlayFiles[i])) {
                int count = overlayPdf.getNumberOfPages();
                pageCounts[i] = count;
                if (count == 1) {
                    cachedPaths[i] = new String[] {overlayFiles[i].getAbsolutePath()};
                } else {
                    cachedPaths[i] = new String[count];
                    int pagesToExtract = Math.min(count, basePageCount);
                    for (int p = 0; p < pagesToExtract; p++) {
                        try (PDDocument singlePageDocument = new PDDocument()) {
                            singlePageDocument.addPage(overlayPdf.getPage(p));
                            File tempFile = Files.createTempFile("overlay-page-", ".pdf").toFile();
                            PdfIOUtils.save(singlePageDocument, tempFile);
                            cachedPaths[i][p] = tempFile.getAbsolutePath();
                            tempFiles.add(tempFile);
                        }
                    }
                }
            }
        }

        int overlayFileIndex = 0;
        int pageCountInCurrentOverlay = 0;
        for (int basePageIndex = 1; basePageIndex <= basePageCount; basePageIndex++) {
            if (pageCountInCurrentOverlay >= pageCounts[overlayFileIndex]) {
                pageCountInCurrentOverlay = 0;
                overlayFileIndex = (overlayFileIndex + 1) % overlayFiles.length;
            }
            overlayGuide.put(
                    basePageIndex, cachedPaths[overlayFileIndex][pageCountInCurrentOverlay]);
            pageCountInCurrentOverlay++;
        }
    }

    private void interleavedOverlay(
            Map<Integer, String> overlayGuide, File[] overlayFiles, int basePageCount)
            throws IOException {
        for (int basePageIndex = 1; basePageIndex <= basePageCount; basePageIndex++) {
            File overlayFile = overlayFiles[(basePageIndex - 1) % overlayFiles.length];

            // Load the overlay document to check its page count
            try (PDDocument overlayPdf = Loader.loadPDF(overlayFile)) {
                int overlayPageCount = overlayPdf.getNumberOfPages();
                if ((basePageIndex - 1) % overlayPageCount < overlayPageCount) {
                    overlayGuide.put(basePageIndex, overlayFile.getAbsolutePath());
                }
            }
        }
    }

    private void fixedRepeatOverlay(
            Map<Integer, String> overlayGuide, File[] overlayFiles, int[] counts, int basePageCount)
            throws IOException {
        if (overlayFiles.length != counts.length) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalidFormat",
                    "Invalid {0} format: {1}",
                    "counts array",
                    "length must match the number of overlay files");
        }
        int currentPage = 1;
        for (int i = 0; i < overlayFiles.length; i++) {
            File overlayFile = overlayFiles[i];
            int repeatCount = counts[i];

            // Load the overlay document to check its page count
            try (PDDocument overlayPdf = Loader.loadPDF(overlayFile)) {
                int overlayPageCount = overlayPdf.getNumberOfPages();
                for (int j = 0; j < repeatCount && currentPage <= basePageCount; j++) {
                    for (int page = 0; page < overlayPageCount; page++) {
                        if (currentPage > basePageCount) break;
                        overlayGuide.put(currentPage++, overlayFile.getAbsolutePath());
                    }
                }
            }
        }
    }
}
