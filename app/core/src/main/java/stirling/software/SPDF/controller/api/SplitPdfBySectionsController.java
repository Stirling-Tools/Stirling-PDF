package stirling.software.SPDF.controller.api;

import java.awt.geom.AffineTransform;
import java.io.IOException;
import java.nio.file.Files;
import java.util.*;
import java.util.stream.IntStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import org.apache.pdfbox.multipdf.LayerUtility;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.PDPageContentStream.AppendMode;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.graphics.form.PDFormXObject;
import org.apache.pdfbox.util.Matrix;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

import io.swagger.v3.oas.annotations.Operation;

import jakarta.validation.Valid;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.MultiFileResponse;
import stirling.software.SPDF.model.SplitTypes;
import stirling.software.SPDF.model.api.SplitPdfBySectionsRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.GeneralApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolArity;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;

@GeneralApi
@Slf4j
@RequiredArgsConstructor
public class SplitPdfBySectionsController {

    // A merged result keeps every section page in memory until it is saved
    private static final int MAX_OUTPUT_PAGES = 100_000;

    private static final int BOOKLET_COLUMNS = 2;
    private static final int LEFT_COLUMN = 0;
    private static final int RIGHT_COLUMN = 1;

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/split-pdf-by-sections",
            resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @MultiFileResponse
    @ToolIO(produces = ToolFormat.PDF, arity = ToolArity.SIMO)
    @Operation(
            summary = "Split PDF pages into smaller sections",
            description =
                    "Split each page of a PDF into smaller sections based on the user's choice"
                            + " which page to split, and how to split ( halves, thirds, quarters, etc.), both"
                            + " vertically and horizontally. BOOKLET_SCAN reverses a scanned booklet by"
                            + " splitting every page into its left and right halves and re-ordering them"
                            + " into reading order.")
    public ResponseEntity<Resource> splitPdf(
            @Valid @ModelAttribute SplitPdfBySectionsRequest request) throws Exception {
        MultipartFile file = request.getFileInput();
        String pageNumbers = request.getPageNumbers();
        SplitTypes splitMode =
                Optional.ofNullable(request.getSplitMode())
                        .map(SplitTypes::valueOf)
                        .orElse(SplitTypes.SPLIT_ALL);

        try (PDDocument sourceDocument = pdfDocumentFactory.load(file)) {
            Set<Integer> pagesToSplit =
                    getPagesToSplit(pageNumbers, splitMode, sourceDocument.getNumberOfPages());

            // Process the PDF based on split parameters
            boolean bookletScan = splitMode == SplitTypes.BOOKLET_SCAN;
            int horiz = bookletScan ? BOOKLET_COLUMNS : request.getHorizontalDivisions() + 1;
            int verti = bookletScan ? 1 : request.getVerticalDivisions() + 1;
            if ((long) pagesToSplit.size() * horiz * verti > MAX_OUTPUT_PAGES) {
                throw ExceptionUtils.createIllegalArgumentException(
                        "error.invalidArgument",
                        "Invalid argument: {0}",
                        "the divisions would produce more than " + MAX_OUTPUT_PAGES + " pages");
            }
            boolean merge = Boolean.TRUE.equals(request.getMerge());
            String filename = GeneralUtils.generateFilename(file.getOriginalFilename(), "");

            if (bookletScan) {
                return splitBookletScan(sourceDocument, merge, filename);
            }

            if (merge) {
                try (PDDocument mergedDoc =
                        pdfDocumentFactory.createNewDocumentBasedOnOldDocument(sourceDocument)) {
                    LayerUtility layerUtility = new LayerUtility(mergedDoc);
                    for (int pageIndex = 0;
                            pageIndex < sourceDocument.getNumberOfPages();
                            pageIndex++) {
                        if (pagesToSplit.contains(pageIndex)) {
                            addSplitPageToTarget(
                                    sourceDocument,
                                    pageIndex,
                                    mergedDoc,
                                    layerUtility,
                                    horiz,
                                    verti);
                        } else {
                            addPageToTarget(sourceDocument, pageIndex, mergedDoc, layerUtility);
                        }
                    }
                    return WebResponseUtils.pdfDocToWebResponse(
                            mergedDoc, filename + ".pdf", tempFileManager);
                }
            } else {
                TempFile zipTempFile = tempFileManager.createManagedTempFile(".zip");
                try {
                    try (ZipOutputStream zipOut =
                            new ZipOutputStream(Files.newOutputStream(zipTempFile.getPath()))) {
                        for (int pageIndex = 0;
                                pageIndex < sourceDocument.getNumberOfPages();
                                pageIndex++) {
                            int pageNum = pageIndex + 1;
                            if (pagesToSplit.contains(pageIndex)) {
                                for (int i = 0; i < horiz; i++) {
                                    for (int j = 0; j < verti; j++) {
                                        try (PDDocument subDoc =
                                                pdfDocumentFactory.createNewDocument()) {
                                            LayerUtility subLayerUtility = new LayerUtility(subDoc);
                                            addSingleSectionToTarget(
                                                    sourceDocument,
                                                    pageIndex,
                                                    subDoc,
                                                    subLayerUtility,
                                                    i,
                                                    j,
                                                    horiz,
                                                    verti);
                                            int sectionNum = i * verti + j + 1;
                                            String entryName =
                                                    filename
                                                            + "_"
                                                            + pageNum
                                                            + "_"
                                                            + sectionNum
                                                            + ".pdf";
                                            saveDocToZip(subDoc, zipOut, entryName);
                                        } catch (IOException e) {
                                            log.error(
                                                    "Error creating section {} for page {}",
                                                    (i * verti + j + 1),
                                                    pageNum,
                                                    e);
                                            throw e;
                                        }
                                    }
                                }
                            } else {
                                try (PDDocument subDoc = pdfDocumentFactory.createNewDocument()) {
                                    LayerUtility subLayerUtility = new LayerUtility(subDoc);
                                    addPageToTarget(
                                            sourceDocument, pageIndex, subDoc, subLayerUtility);
                                    String entryName = filename + "_" + pageNum + "_1.pdf";
                                    saveDocToZip(subDoc, zipOut, entryName);
                                } catch (IOException e) {
                                    log.error("Error processing unsplit page {}", pageNum, e);
                                    throw e;
                                }
                            }
                        }
                    } catch (IOException e) {
                        log.error("Error creating ZIP file with split PDF sections", e);
                        throw e;
                    }
                    return WebResponseUtils.zipFileToWebResponse(
                            zipTempFile, filename + "_split.zip");
                } catch (Exception ex) {
                    zipTempFile.close();
                    throw ex;
                }
            }
        } catch (Exception e) {
            log.error("Error splitting PDF file: {}", file.getOriginalFilename(), e);
            throw e;
        }
    }

    private ResponseEntity<Resource> splitBookletScan(
            PDDocument sourceDocument, boolean merge, String filename) throws IOException {
        if (merge) {
            try (PDDocument mergedDoc =
                    pdfDocumentFactory.createNewDocumentBasedOnOldDocument(sourceDocument)) {
                LayerUtility layerUtility = new LayerUtility(mergedDoc);
                addBookletScanPagesToTarget(sourceDocument, mergedDoc, layerUtility);
                return WebResponseUtils.pdfDocToWebResponse(
                        mergedDoc, filename + ".pdf", tempFileManager);
            }
        }
        TempFile zipTempFile = tempFileManager.createManagedTempFile(".zip");
        try {
            try (ZipOutputStream zipOut =
                    new ZipOutputStream(Files.newOutputStream(zipTempFile.getPath()))) {
                addBookletScanPagesToZip(sourceDocument, zipOut, filename);
            }
            return WebResponseUtils.zipFileToWebResponse(zipTempFile, filename + "_split.zip");
        } catch (Exception ex) {
            zipTempFile.close();
            throw ex;
        }
    }

    private void addPageToTarget(
            PDDocument sourceDoc, int pageIndex, PDDocument targetDoc, LayerUtility layerUtility)
            throws IOException {
        PDPage sourcePage = sourceDoc.getPage(pageIndex);
        PDPage newPage = new PDPage(sourcePage.getMediaBox());
        targetDoc.addPage(newPage);

        PDFormXObject form = layerUtility.importPageAsForm(sourceDoc, pageIndex);
        try (PDPageContentStream contentStream =
                new PDPageContentStream(targetDoc, newPage, AppendMode.APPEND, true, true)) {
            contentStream.drawForm(form);
        } catch (IOException e) {
            log.error("Error adding page {} to target document", pageIndex, e);
            throw e;
        }
    }

    private void addSplitPageToTarget(
            PDDocument sourceDoc,
            int pageIndex,
            PDDocument targetDoc,
            LayerUtility layerUtility,
            int totalHoriz,
            int totalVert)
            throws IOException {
        PDPage sourcePage = sourceDoc.getPage(pageIndex);
        PDRectangle mediaBox = sourcePage.getMediaBox();
        float width = mediaBox.getWidth();
        float height = mediaBox.getHeight();
        float subPageWidth = width / totalHoriz;
        float subPageHeight = height / totalVert;

        PDFormXObject form = layerUtility.importPageAsForm(sourceDoc, pageIndex);

        for (int i = 0; i < totalHoriz; i++) {
            for (int j = 0; j < totalVert; j++) {
                PDPage subPage = new PDPage(new PDRectangle(subPageWidth, subPageHeight));
                targetDoc.addPage(subPage);

                try (PDPageContentStream contentStream =
                        new PDPageContentStream(
                                targetDoc, subPage, AppendMode.APPEND, true, true)) {
                    float translateX = -subPageWidth * i;
                    float translateY = -subPageHeight * (totalVert - 1 - j);

                    contentStream.saveGraphicsState();
                    contentStream.addRect(0, 0, subPageWidth, subPageHeight);
                    contentStream.clip();
                    contentStream.transform(new Matrix(1, 0, 0, 1, translateX, translateY));
                    contentStream.drawForm(form);
                    contentStream.restoreGraphicsState();
                } catch (IOException e) {
                    log.error(
                            "Error adding split section ({}, {}) for page {}", i, j, pageIndex, e);
                    throw e;
                }
            }
        }
    }

    private void addSingleSectionToTarget(
            PDDocument sourceDoc,
            int pageIndex,
            PDDocument targetDoc,
            LayerUtility layerUtility,
            int horizIndex,
            int vertIndex,
            int totalHoriz,
            int totalVert)
            throws IOException {
        PDPage sourcePage = sourceDoc.getPage(pageIndex);
        PDRectangle mediaBox = sourcePage.getMediaBox();
        float subPageWidth = mediaBox.getWidth() / totalHoriz;
        float subPageHeight = mediaBox.getHeight() / totalVert;

        PDPage subPage = new PDPage(new PDRectangle(subPageWidth, subPageHeight));
        targetDoc.addPage(subPage);

        PDFormXObject form = layerUtility.importPageAsForm(sourceDoc, pageIndex);

        try (PDPageContentStream contentStream =
                new PDPageContentStream(targetDoc, subPage, AppendMode.APPEND, true, true)) {
            float translateX = -subPageWidth * horizIndex;
            float translateY = -subPageHeight * (totalVert - 1 - vertIndex);

            contentStream.saveGraphicsState();
            contentStream.addRect(0, 0, subPageWidth, subPageHeight);
            contentStream.clip();
            contentStream.transform(new Matrix(1, 0, 0, 1, translateX, translateY));
            contentStream.drawForm(form);
            contentStream.restoreGraphicsState();
        } catch (IOException e) {
            log.error(
                    "Error adding single section ({}, {}) for page {} to target",
                    horizIndex,
                    vertIndex,
                    pageIndex,
                    e);
            throw e;
        }
    }

    private void addBookletScanPagesToTarget(
            PDDocument sourceDoc, PDDocument targetDoc, LayerUtility layerUtility)
            throws IOException {
        for (BookletSlot slot : getBookletScanSlots(sourceDoc.getNumberOfPages())) {
            addBookletScanHalfToTarget(
                    sourceDoc, slot.pageIndex(), targetDoc, layerUtility, slot.columnIndex());
        }
    }

    private void addBookletScanPagesToZip(
            PDDocument sourceDoc, ZipOutputStream zipOut, String filename) throws IOException {
        int outputPageNumber = 1;
        for (BookletSlot slot : getBookletScanSlots(sourceDoc.getNumberOfPages())) {
            try (PDDocument subDoc = pdfDocumentFactory.createNewDocument()) {
                LayerUtility subLayerUtility = new LayerUtility(subDoc);
                addBookletScanHalfToTarget(
                        sourceDoc, slot.pageIndex(), subDoc, subLayerUtility, slot.columnIndex());
                saveDocToZip(subDoc, zipOut, filename + "_" + outputPageNumber + ".pdf");
            }
            outputPageNumber++;
        }
    }

    private void addBookletScanHalfToTarget(
            PDDocument sourceDoc,
            int pageIndex,
            PDDocument targetDoc,
            LayerUtility layerUtility,
            int columnIndex)
            throws IOException {
        PDPage sourcePage = sourceDoc.getPage(pageIndex);
        PDRectangle cropBox = sourcePage.getCropBox();
        float x0 = cropBox.getLowerLeftX();
        float y0 = cropBox.getLowerLeftY();
        float width = cropBox.getWidth();
        float height = cropBox.getHeight();
        int rotation = Math.floorMod(sourcePage.getRotation(), 360);
        boolean quarterTurn = rotation == 90 || rotation == 270;
        float displayedWidth = quarterTurn ? height : width;
        float displayedHeight = quarterTurn ? width : height;
        float halfWidth = displayedWidth / BOOKLET_COLUMNS;

        PDPage subPage = new PDPage(new PDRectangle(halfWidth, displayedHeight));
        targetDoc.addPage(subPage);

        PDFormXObject form = layerUtility.importPageAsForm(sourceDoc, pageIndex);
        // importPageAsForm fits rotated pages into the unrotated view box, so use the raw
        // page content with its own matrix and place the visible CropBox upright below.
        form.setMatrix(new AffineTransform());
        form.setBBox(new PDRectangle(x0, y0, width, height));

        float a;
        float b;
        float c;
        float d;
        float tx;
        float ty;
        switch (rotation) {
            case 90 -> {
                a = 0;
                b = -1;
                c = 1;
                d = 0;
                tx = -y0;
                ty = width + x0;
            }
            case 180 -> {
                a = -1;
                b = 0;
                c = 0;
                d = -1;
                tx = width + x0;
                ty = height + y0;
            }
            case 270 -> {
                a = 0;
                b = 1;
                c = -1;
                d = 0;
                tx = height + y0;
                ty = -x0;
            }
            default -> {
                a = 1;
                b = 0;
                c = 0;
                d = 1;
                tx = -x0;
                ty = -y0;
            }
        }

        try (PDPageContentStream contentStream =
                new PDPageContentStream(targetDoc, subPage, AppendMode.APPEND, true, true)) {
            contentStream.saveGraphicsState();
            contentStream.addRect(0, 0, halfWidth, displayedHeight);
            contentStream.clip();
            contentStream.transform(new Matrix(a, b, c, d, tx - halfWidth * columnIndex, ty));
            contentStream.drawForm(form);
            contentStream.restoreGraphicsState();
        } catch (IOException ex) {
            log.error("Error adding booklet scan half for page {}", pageIndex, ex);
            throw ex;
        }
    }

    List<BookletSlot> getBookletScanSlots(int pageCount) {
        List<BookletSlot> slots = new ArrayList<>(pageCount * 2);
        // Front spreads (even input pages) keep their low page on the right and back spreads
        // (odd input pages) keep it on the left, so the low half alternates right/left and the
        // high half repeats that order walking the spreads backwards.
        for (int pageIndex = 0; pageIndex < pageCount; pageIndex++) {
            slots.add(new BookletSlot(pageIndex, pageIndex % 2 == 0 ? RIGHT_COLUMN : LEFT_COLUMN));
        }
        for (int pageIndex = pageCount - 1; pageIndex >= 0; pageIndex--) {
            slots.add(new BookletSlot(pageIndex, pageIndex % 2 == 0 ? LEFT_COLUMN : RIGHT_COLUMN));
        }
        return slots;
    }

    record BookletSlot(int pageIndex, int columnIndex) {}

    private void saveDocToZip(PDDocument doc, ZipOutputStream zipOut, String entryName)
            throws IOException {
        ZipEntry entry = new ZipEntry(entryName);
        zipOut.putNextEntry(entry);
        doc.save(zipOut);
        zipOut.closeEntry();
    }

    // Based on the mode, get the pages that need to be split and return the pages set
    private Set<Integer> getPagesToSplit(String pageNumbers, SplitTypes splitMode, int totalPages) {
        Set<Integer> pagesToSplit = new HashSet<>();

        switch (splitMode) {
            case CUSTOM:
                if (pageNumbers == null || pageNumbers.isBlank()) {
                    throw ExceptionUtils.createIllegalArgumentException(
                            "error.argumentRequired",
                            "{0} is required for {1} mode",
                            "page numbers",
                            "custom");
                }
                GeneralUtils.requireValidPageSelection(pageNumbers, totalPages);
                String[] pageOrderArr = pageNumbers.split(",");
                List<Integer> pageListToSplit =
                        GeneralUtils.parsePageList(pageOrderArr, totalPages, false);
                pagesToSplit.addAll(pageListToSplit);
                break;

            case SPLIT_ALL:
            case BOOKLET_SCAN:
                pagesToSplit.addAll(IntStream.range(0, totalPages).boxed().toList());
                break;

            case SPLIT_ALL_EXCEPT_FIRST:
                pagesToSplit.addAll(IntStream.range(1, totalPages).boxed().toList());
                break;

            case SPLIT_ALL_EXCEPT_LAST:
                pagesToSplit.addAll(IntStream.range(0, totalPages - 1).boxed().toList());
                break;

            case SPLIT_ALL_EXCEPT_FIRST_AND_LAST:
                pagesToSplit.addAll(IntStream.range(1, totalPages - 1).boxed().toList());
                break;

            default:
                throw ExceptionUtils.createIllegalArgumentException(
                        "error.invalidFormat", "Invalid {0} format: {1}", "split mode", splitMode);
        }

        return pagesToSplit;
    }
}
