package stirling.software.SPDF.controller.api;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.text.Normalizer;
import java.util.*;

import org.apache.pdfbox.pdmodel.*;
import org.apache.pdfbox.pdmodel.common.PDMetadata;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDDocumentOutline;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDOutlineItem;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.pdmodel.interactive.form.PDField;
import org.apache.pdfbox.pdmodel.interactive.form.PDSignatureField;
import org.apache.xmpbox.XMPMetadata;
import org.apache.xmpbox.schema.XMPBasicSchema;
import org.jspecify.annotations.NonNull;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.multipart.MultipartFile;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.api.general.MergePdfsRequest;
import stirling.software.SPDF.utils.text.TocFontResolver;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.GeneralApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolArity;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.PdfMetadataService;
import stirling.software.common.util.*;
import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.PdfMerge;
import stirling.software.jpdfium.doc.Bookmark;
import stirling.software.jpdfium.doc.PdfBookmarkEditor;
import stirling.software.jpdfium.doc.PdfBookmarkEditor.BookmarkTree;

@GeneralApi
@Slf4j
@RequiredArgsConstructor
public class MergeController {
    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;
    public static final int ENTRIES_PER_TOC_PAGE = 32;

    public PDDocument mergeDocuments(List<PDDocument> documents) throws IOException {
        PDDocument mergedDoc = pdfDocumentFactory.createNewDocument();
        boolean success = false;
        try {
            for (PDDocument doc : documents) {
                for (PDPage page : doc.getPages()) {
                    mergedDoc.addPage(page);
                }
            }
            success = true;
            return mergedDoc;
        } finally {
            if (!success) {
                mergedDoc.close();
            }
        }
    }

    private static MultipartFile[] reorderFilesByProvidedOrder(
            MultipartFile[] files, String fileOrder) {
        String[] desired =
                stirling.software.common.util.RegexPatternUtils.getInstance()
                        .getNewlineSplitPattern()
                        .split(fileOrder);

        List<MultipartFile> remaining = new ArrayList<>(Arrays.asList(files));
        List<MultipartFile> ordered = new ArrayList<>(files.length);

        for (String name : desired) {
            name = name.trim();
            if (name.isEmpty()) {
                log.debug("Skipping empty entry");
                continue;
            }
            int idx = indexOfByOriginalFilename(remaining, name);
            if (idx >= 0) {
                ordered.add(remaining.remove(idx));
            } else {
                log.debug("Filename from order list not found in uploaded files: {}", name);
            }
        }

        ordered.addAll(remaining);
        return ordered.toArray(new MultipartFile[0]);
    }

    private Comparator<MultipartFile> getSortComparator(String sortType) {
        return switch (sortType) {
            case "byFileName" ->
                    Comparator.comparing(
                            (MultipartFile mf) -> {
                                String name = mf.getOriginalFilename();
                                return name == null ? "" : name;
                            },
                            String.CASE_INSENSITIVE_ORDER);
            case "byDateModified" ->
                    (file1, file2) -> {
                        long t1 = getPdfDateTimeSafe(file1);
                        long t2 = getPdfDateTimeSafe(file2);
                        return Long.compare(t2, t1);
                    };
            case "byDateCreated" ->
                    (file1, file2) -> {
                        long t1 = getPdfDateTimeSafe(file1);
                        long t2 = getPdfDateTimeSafe(file2);
                        return Long.compare(t2, t1);
                    };
            case "byPDFTitle" ->
                    // Titles must be read per file: a pairwise load that returns 0 when either
                    // side is unreadable (an image input) makes the comparator intransitive.
                    Comparator.comparing(
                            this::getPdfTitleSafe,
                            Comparator.nullsLast(String.CASE_INSENSITIVE_ORDER));
            case "orderProvided" -> (file1, file2) -> 0;
            default -> (file1, file2) -> 0;
        };
    }

    private void addTableOfContents(PDDocument mergedDocument, MultipartFile[] files) {
        PDDocumentOutline outline = new PDDocumentOutline();
        mergedDocument.getDocumentCatalog().setDocumentOutline(outline);

        int pageIndex = 0;
        for (MultipartFile file : files) {
            String filename = file.getOriginalFilename();
            String title = GeneralUtils.removeExtension(filename);

            PDOutlineItem item = new PDOutlineItem();
            item.setTitle(title);

            if (pageIndex < mergedDocument.getNumberOfPages()) {
                PDPage page = mergedDocument.getPage(pageIndex);
                item.setDestination(page);
            }
            outline.addLast(item);

            try (PDDocument doc = pdfDocumentFactory.load(file)) {
                pageIndex += doc.getNumberOfPages();
            } catch (IOException e) {
                ExceptionUtils.logException("document loading for TOC generation", e);
                pageIndex++;
            }
        }
    }

    /** Null when the file has no title or is not a loadable PDF (an image), sorting those last. */
    private String getPdfTitleSafe(MultipartFile file) {
        try (PDDocument doc = pdfDocumentFactory.load(file)) {
            PDDocumentInformation info = doc.getDocumentInformation();
            return info != null ? info.getTitle() : null;
        } catch (IOException e) {
            return null;
        }
    }

    private long getPdfDateTimeSafe(MultipartFile file) {
        try {
            try (PDDocument doc = pdfDocumentFactory.load(file)) {
                PDDocumentInformation info = doc.getDocumentInformation();
                if (info != null) {
                    if (info.getModificationDate() != null) {
                        return info.getModificationDate().getTimeInMillis();
                    }
                    if (info.getCreationDate() != null) {
                        return info.getCreationDate().getTimeInMillis();
                    }
                }

                PDMetadata metadata = doc.getDocumentCatalog().getMetadata();
                if (metadata != null) {
                    try {
                        XMPMetadata xmp = XmpUtils.parse(metadata, true);
                        XMPBasicSchema basic = xmp.getXMPBasicSchema();
                        if (basic != null) {
                            if (basic.getModifyDate() != null) {
                                return basic.getModifyDate().getTimeInMillis();
                            }
                            if (basic.getCreateDate() != null) {
                                return basic.getCreateDate().getTimeInMillis();
                            }
                        }
                    } catch (Exception e) {
                        log.debug(
                                "Unable to read XMP metadata dates from uploaded file: {}",
                                e.getMessage());
                    }
                }
            }
        } catch (IOException e) {
            log.debug("Unable to read PDF dates from uploaded file: {}", e.getMessage());
        }
        return 0L;
    }

    private static int indexOfByOriginalFilename(List<MultipartFile> list, String name) {
        for (int i = 0; i < list.size(); i++) {
            MultipartFile f = list.get(i);
            if (name.equals(f.getOriginalFilename())) return i;
        }
        return -1;
    }

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/merge-pdfs",
            resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @StandardPdfResponse
    @ToolIO(
            accepts = {ToolFormat.PDF, ToolFormat.IMAGE},
            // The installed ImageIO readers cover these; ToolFormat.IMAGE's ai has none.
            inputExtensions = {
                "pdf", "png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp", "svg", "psd"
            },
            produces = ToolFormat.PDF,
            arity = ToolArity.MISO)
    @Operation(
            summary = "Merge multiple PDF files into one",
            description =
                    "This endpoint merges multiple PDF files into a single PDF file. The merged"
                            + " file will contain all pages from the input files in the order they were"
                            + " provided. Image inputs are converted to PDF pages before merging.")
    public ResponseEntity<Resource> mergePdfs(
            @ModelAttribute MergePdfsRequest request,
            @RequestParam(value = "fileOrder", required = false) String fileOrder)
            throws IOException {
        List<File> filesToDelete = new ArrayList<>();
        TempFile outputTempFile = null;

        boolean removeCertSign = Boolean.TRUE.equals(request.getRemoveCertSign());
        boolean generateBookmarks =
                request.isGenerateBookmarks() || Boolean.TRUE.equals(request.getGenerateToc());
        boolean generateTocPage = request.isGenerateTocPage();
        boolean interleave = request.isInterleave();
        boolean reverseEvenFiles = request.isReverseEvenFiles();

        MultipartFile[] files = request.getFileInput();
        if (files == null) {
            files = new MultipartFile[0];
        }

        if (fileOrder != null && !fileOrder.isBlank()) {
            log.info("Reordering files based on fileOrder parameter");
            files = reorderFilesByProvidedOrder(files, fileOrder);
        } else {
            log.debug("Sorting files based on sortType: {}", request.getSortType());
            Arrays.sort(files, getSortComparator(request.getSortType()));
        }

        try (TempFile mt = new TempFile(tempFileManager, ".pdf")) {

            List<Path> inputPaths = new ArrayList<>(files.length);
            List<Integer> invalidIndexes = new ArrayList<>();
            for (int index = 0; index < files.length; index++) {
                MultipartFile multipartFile = files[index];
                File tempFile;
                if (isImageFile(multipartFile)) {
                    // Convert images to PDF so JPDFium can merge them; fall back to the raw
                    // upload if conversion fails so pre-validate can flag it.
                    try {
                        tempFile = convertImageToPdf(multipartFile);
                    } catch (Exception e) {
                        ExceptionUtils.logException("image to PDF conversion for merge", e);
                        tempFile = tempFileManager.convertMultipartFileToFile(multipartFile);
                    }
                } else {
                    tempFile = tempFileManager.convertMultipartFileToFile(multipartFile);
                }
                filesToDelete.add(tempFile);
                inputPaths.add(tempFile.toPath());

                try (PdfDocument ignored = PdfDocument.open(tempFile.toPath())) {
                } catch (Exception e) {
                    ExceptionUtils.logException("PDF pre-validate", e);
                    invalidIndexes.add(index);
                }
            }

            List<Map<String, String>> inputCustomInfo =
                    readInputCustomInfo(inputPaths, invalidIndexes);
            boolean customInfoNeedsRewrite =
                    inputCustomInfo == null
                            || inputCustomInfo.stream().anyMatch(entries -> !entries.isEmpty());
            Map<String, String> customInfo =
                    inputCustomInfo == null
                            ? Map.of()
                            : PdfMetadataService.agreedCustomInfo(inputCustomInfo);

            int tocOffset = 0;
            if (generateTocPage) {
                File tocDocument =
                        generateToc(
                                toFileWithPageCount(files, inputPaths),
                                interleave && files.length > 1);
                filesToDelete.add(tocDocument);
                inputPaths.addFirst(tocDocument.toPath());
                tocOffset = 1;
            }

            int[] pageCounts;
            try {
                pageCounts =
                        mergeWithJpdfium(
                                inputPaths,
                                files,
                                generateBookmarks,
                                tocOffset,
                                interleave && files.length > 1,
                                reverseEvenFiles,
                                mt.getFile().toPath());
            } catch (IOException e) {
                ExceptionUtils.logException("PDF merge", e);
                if (PdfErrorUtils.isCorruptedPdfError(e)) {
                    throw ExceptionUtils.createMultiplePdfCorruptedException(e);
                }
                throw e;
            }

            int[] interleaveOrder =
                    interleave && files.length > 1
                            ? computeInterleaveOrder(pageCounts, tocOffset, reverseEvenFiles)
                            : null;

            boolean sigFlattenNeeded = false;
            if (removeCertSign) {
                try (PdfDocument check = PdfDocument.open(mt.getFile().toPath())) {
                    sigFlattenNeeded = !check.signatures().isEmpty();
                } catch (Exception e) {
                    log.debug(
                            "JPDFium signature pre-check failed; falling back to PDFBox flatten:"
                                    + " {}",
                            e.getMessage());
                    sigFlattenNeeded = true;
                }
                if (!sigFlattenNeeded) {
                    log.info(
                            "removeCertSign requested but merged document has no signature"
                                    + " fields; skipping PDFBox flatten pass");
                }
            }

            if (sigFlattenNeeded || interleaveOrder != null) {
                outputTempFile =
                        rewriteMerged(mt.getFile(), sigFlattenNeeded, customInfo, interleaveOrder);
            } else if (customInfoNeedsRewrite) {
                try {
                    outputTempFile = rewriteMerged(mt.getFile(), false, customInfo, null);
                } catch (IOException | RuntimeException e) {
                    log.warn("Could not carry custom metadata into the merged PDF", e);
                }
            }
            if (outputTempFile == null) {
                outputTempFile = new TempFile(tempFileManager, ".pdf");
                try {
                    Files.copy(
                            mt.getFile().toPath(),
                            outputTempFile.getFile().toPath(),
                            java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                } catch (Exception e) {
                    outputTempFile.close();
                    outputTempFile = null;
                    throw e;
                }
            }
        } catch (Exception ex) {
            if (outputTempFile != null) {
                outputTempFile.close();
            }
            if (ex instanceof IOException && PdfErrorUtils.isCorruptedPdfError((IOException) ex)) {
                log.warn("Corrupted PDF detected in merge pdf process: {}", ex.getMessage());
            } else {
                log.error("Error in merge pdf process", ex);
            }
            throw ex;
        } finally {
            for (File file : filesToDelete) {
                tempFileManager.deleteTempFile(file);
            }
        }

        String firstFilename = files.length > 0 ? files[0].getOriginalFilename() : null;
        String mergedFileName = GeneralUtils.generateFilename(firstFilename, "_merged.pdf");

        return WebResponseUtils.pdfFileToWebResponse(outputTempFile, mergedFileName);
    }

    static int[] computeInterleaveOrder(int[] pageCounts, int tocOffset, boolean reverseEvenFiles) {
        int totalPages = 0;
        for (int count : pageCounts) {
            totalPages += count;
        }
        int[] order = new int[totalPages];
        int pos = 0;

        int runningOffset = 0;
        for (int i = 0; i < tocOffset && i < pageCounts.length; i++) {
            for (int p = 0; p < pageCounts[i]; p++) {
                order[pos++] = runningOffset + p;
            }
            runningOffset += pageCounts[i];
        }

        int docCount = pageCounts.length - tocOffset;
        if (docCount <= 0) {
            return order;
        }

        int[] docOffsets = new int[docCount];
        int[] docCounts = new int[docCount];
        int maxPages = 0;
        for (int d = 0; d < docCount; d++) {
            docOffsets[d] = runningOffset;
            docCounts[d] = pageCounts[tocOffset + d];
            runningOffset += docCounts[d];
            if (docCounts[d] > maxPages) {
                maxPages = docCounts[d];
            }
        }

        for (int p = 0; p < maxPages; p++) {
            for (int d = 0; d < docCount; d++) {
                if (p < docCounts[d]) {
                    int pageInDoc = (reverseEvenFiles && (d % 2 == 1)) ? (docCounts[d] - 1 - p) : p;
                    order[pos++] = docOffsets[d] + pageInDoc;
                }
            }
        }
        return order;
    }

    private static void reorderPagesInPlace(PDDocument document, int[] pageOrder) {
        int totalPages = document.getNumberOfPages();
        if (pageOrder.length != totalPages) {
            return;
        }
        List<PDPage> reordered = new ArrayList<>(totalPages);
        for (int idx : pageOrder) {
            reordered.add(document.getPage(idx));
        }
        PDPageTree pages = document.getPages();
        for (int i = totalPages - 1; i >= 0; i--) {
            pages.remove(i);
        }
        for (PDPage page : reordered) {
            pages.add(page);
        }
    }

    private TempFile rewriteMerged(
            File merged,
            boolean flattenSignatures,
            Map<String, String> customInfo,
            int[] interleaveOrder)
            throws IOException {
        TempFile output = new TempFile(tempFileManager, ".pdf");
        boolean readOnly = !flattenSignatures && interleaveOrder == null;
        try (PDDocument mergedDocument = pdfDocumentFactory.load(merged, readOnly)) {
            if (flattenSignatures) {
                flattenSignatureFields(mergedDocument);
            }
            if (interleaveOrder != null) {
                reorderPagesInPlace(mergedDocument, interleaveOrder);
            }
            PdfMetadataService.replaceCustomInfo(mergedDocument, customInfo);
            mergedDocument.save(output.getFile());
        } catch (IOException | RuntimeException e) {
            output.close();
            throw e;
        }
        return output;
    }

    private static void flattenSignatureFields(PDDocument document) throws IOException {
        PDAcroForm acroForm = document.getDocumentCatalog().getAcroForm();
        if (acroForm == null) {
            return;
        }
        List<PDField> fieldsToRemove =
                acroForm.getFields().stream().filter(PDSignatureField.class::isInstance).toList();
        if (!fieldsToRemove.isEmpty()) {
            acroForm.flatten(fieldsToRemove, false);
        }
    }

    private List<Map<String, String>> readInputCustomInfo(
            List<Path> inputPaths, List<Integer> skip) {
        List<Map<String, String>> sources = new ArrayList<>();
        for (int index = 0; index < inputPaths.size(); index++) {
            if (skip.contains(index)) {
                continue;
            }
            try (PDDocument doc = pdfDocumentFactory.load(inputPaths.get(index).toFile(), true)) {
                sources.add(PdfMetadataService.readCustomInfo(doc));
            } catch (IOException | RuntimeException e) {
                log.debug("Unable to read custom metadata from merge input: {}", e.getMessage());
                return null;
            }
        }
        return sources;
    }

    private MultipartFileWithPdfPageCount[] toFileWithPageCount(
            MultipartFile[] files, List<Path> inputPaths) {
        List<MultipartFileWithPdfPageCount> result = new ArrayList<>(files.length);
        for (int i = 0; i < files.length; i++) {
            try (PdfDocument pdf = PdfDocument.open(inputPaths.get(i))) {
                result.add(new MultipartFileWithPdfPageCount(files[i], pdf.pageCount()));
            }
        }
        return result.toArray(MultipartFileWithPdfPageCount[]::new);
    }

    private File generateToc(MultipartFileWithPdfPageCount[] files, boolean interleave)
            throws IOException {
        File tocPage = tempFileManager.createTempFile(".pdf");

        int tocFilesToGenerate = (files.length + 31) / ENTRIES_PER_TOC_PAGE;
        int[] startPages = new int[files.length];
        if (interleave) {
            int interleavedOffset = 0;
            for (int i = 0; i < files.length; i++) {
                startPages[i] = tocFilesToGenerate + 1 + interleavedOffset;
                if (files[i].pageCount() > 0) {
                    interleavedOffset++;
                }
            }
        } else {
            int cumulativePage = tocFilesToGenerate + 1;
            for (int i = 0; i < files.length; i++) {
                startPages[i] = cumulativePage;
                cumulativePage += files[i].pageCount();
            }
        }

        try (PDDocument document = new PDDocument()) {
            TocFontResolver fonts = new TocFontResolver(document);
            for (int i = 0; i < tocFilesToGenerate; i++) {
                int from = i * ENTRIES_PER_TOC_PAGE;
                int to = Math.min((i + 1) * ENTRIES_PER_TOC_PAGE, files.length);
                addTocPage(
                        Arrays.copyOfRange(files, from, to),
                        Arrays.copyOfRange(startPages, from, to),
                        document,
                        fonts,
                        i == 0,
                        from);
            }

            try (ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
                document.save(baos);

                Files.write(tocPage.toPath(), baos.toByteArray());
            }
        } catch (IOException | RuntimeException e) {
            tempFileManager.deleteTempFile(tocPage);
            throw e;
        }

        return tocPage;
    }

    private static void addTocPage(
            MultipartFileWithPdfPageCount[] files,
            int[] entryStartPages,
            PDDocument document,
            TocFontResolver fonts,
            boolean generateTitle,
            int indexOffset)
            throws IOException {
        PDPage blankPage = new PDPage(PDRectangle.A4);
        float pageWidth = PDRectangle.A4.getWidth();
        float pageHeight = PDRectangle.A4.getHeight();

        PDFont contentFont = fonts.primaryFont();

        int contentFontSize = 10;

        try (PDPageContentStream cs =
                new PDPageContentStream(
                        document, blankPage, PDPageContentStream.AppendMode.APPEND, false, false)) {

            if (generateTitle) {
                addTocTitle(cs, pageWidth, pageHeight);
            }

            float tocContentStartHeight = pageHeight - 130;
            float lineHeight = 20;
            int tocContentPadding = 80;

            String space = " ";
            String dot = ".";

            for (int i = 0; i < files.length; i++) {
                cs.beginText();
                MultipartFile multipartFile = files[i].file;
                cs.newLineAtOffset(tocContentPadding, tocContentStartHeight - (i * lineHeight));

                float target = pageWidth - tocContentPadding;
                int currentDocumentPageStart = entryStartPages[i];
                float pageCountWidth =
                        contentFont.getStringWidth(String.valueOf(currentDocumentPageStart))
                                / 1000
                                * contentFontSize;

                float spaceWidth = contentFont.getStringWidth(space) / 1000 * contentFontSize;
                float dotWidth = contentFont.getStringWidth(dot) / 1000 * contentFontSize;
                float numberMargin = dotWidth * 2;

                float end = target - pageCountWidth - spaceWidth - numberMargin;

                String title =
                        Normalizer.normalize(
                                getTocTitle(multipartFile, indexOffset + i), Normalizer.Form.NFC);
                List<TocFontResolver.TextRun> entryRuns =
                        fonts.fitToWidth(title, contentFontSize, end - tocContentPadding);

                float start = tocContentPadding + TocFontResolver.width(entryRuns, contentFontSize);
                StringBuilder dots = generateDots(contentFont, contentFontSize, start, end);

                for (TocFontResolver.TextRun run : entryRuns) {
                    cs.setFont(run.font(), contentFontSize);
                    cs.showText(run.text());
                }
                cs.setFont(contentFont, contentFontSize);
                cs.showText(space + dots);

                cs.newLineAtOffset(target - tocContentPadding - pageCountWidth, 0);
                cs.showText(String.valueOf(currentDocumentPageStart));
                cs.endText();
            }
        }

        document.addPage(blankPage);
    }

    private static void addTocTitle(PDPageContentStream cs, float pageWidth, float pageHeight)
            throws IOException {
        PDType1Font titleFont = new PDType1Font(Standard14Fonts.FontName.HELVETICA_BOLD);
        int titleFontSize = 16;

        cs.beginText();
        cs.setFont(titleFont, titleFontSize);
        String title = "Contents";
        float centeredTitle =
                pageWidth / 2 - (titleFont.getStringWidth(title) / 1000f * titleFontSize) / 2;
        cs.newLineAtOffset(centeredTitle, pageHeight - 70);
        cs.showText(title);
        cs.endText();
    }

    private static @NonNull StringBuilder generateDots(
            PDFont contentFont, int contentFontSize, float start, float end) throws IOException {
        StringBuilder dots = new StringBuilder();
        String dot = ".";

        float dotWidth = contentFont.getStringWidth(dot) / 1000 * contentFontSize;
        float j = start;
        while (j < end) {
            dots.append(dot);
            j += dotWidth;
        }

        return dots;
    }

    private record MultipartFileWithPdfPageCount(MultipartFile file, int pageCount) {}

    private boolean isImageFile(MultipartFile file) {
        String contentType = file.getContentType();
        if (contentType != null && contentType.toLowerCase(Locale.ROOT).startsWith("image/")) {
            return true;
        }
        String filename = file.getOriginalFilename();
        if (filename == null) {
            return false;
        }
        int dot = filename.lastIndexOf('.');
        if (dot < 0 || dot == filename.length() - 1) {
            return false;
        }
        return ToolFormat.IMAGE
                .getExtensions()
                .contains(filename.substring(dot + 1).toLowerCase(Locale.ROOT));
    }

    private File convertImageToPdf(MultipartFile image) throws IOException {
        byte[] pdfBytes =
                PdfUtils.imageToPdf(
                        new MultipartFile[] {image},
                        "maintainAspectRatio",
                        false,
                        "color",
                        pdfDocumentFactory);
        File pdfFile = tempFileManager.createTempFile(".pdf");
        try {
            Files.write(pdfFile.toPath(), pdfBytes);
        } catch (IOException e) {
            tempFileManager.deleteTempFile(pdfFile);
            throw e;
        }
        return pdfFile;
    }

    private int[] mergeWithJpdfium(
            List<Path> inputPaths,
            MultipartFile[] files,
            boolean generateToc,
            int tocOffset,
            boolean interleave,
            boolean reverseEvenFiles,
            Path outputPath)
            throws IOException {
        if (inputPaths.isEmpty()) {
            try (PdfDocument empty = PdfDocument.open(new byte[0])) {
                empty.save(outputPath);
            } catch (Exception ignored) {
                Files.write(outputPath, new byte[0]);
            }
            return new int[0];
        }

        List<PdfDocument> docs = new ArrayList<>(inputPaths.size());
        int[] pageCounts = new int[inputPaths.size()];
        int[] pageOffsets = new int[inputPaths.size()];
        List<List<Bookmark>> sourceBookmarks = new ArrayList<>(inputPaths.size());
        int runningOffset = 0;
        try {
            for (int i = 0; i < inputPaths.size(); i++) {
                Path p = inputPaths.get(i);
                PdfDocument doc = PdfDocument.open(p);
                docs.add(doc);
                pageCounts[i] = doc.pageCount();
                pageOffsets[i] = runningOffset;
                sourceBookmarks.add(doc.bookmarks());
                runningOffset += pageCounts[i];
            }

            BookmarkTree combinedTree =
                    buildCombinedBookmarkTree(
                            files,
                            pageOffsets,
                            pageCounts,
                            tocOffset,
                            sourceBookmarks,
                            generateToc,
                            interleave,
                            reverseEvenFiles);

            try (PdfDocument merged = PdfMerge.merge(docs)) {
                if (combinedTree.entries().isEmpty()) {
                    merged.save(outputPath);
                } else {
                    PdfBookmarkEditor.setBookmarks(merged, combinedTree, outputPath);
                }
            }
        } catch (RuntimeException e) {
            throw new IOException("JPDFium merge failed", e);
        } finally {
            for (PdfDocument doc : docs) {
                try {
                    doc.close();
                } catch (Exception ignored) {
                }
            }
        }
        return pageCounts;
    }

    private BookmarkTree buildCombinedBookmarkTree(
            MultipartFile[] files,
            int[] pageOffsets,
            int[] pageCounts,
            int tocOffset,
            List<List<Bookmark>> sourceBookmarks,
            boolean generateToc,
            boolean interleave,
            boolean reverseEvenFiles) {
        BookmarkTree.Builder builder = BookmarkTree.builder();

        int[] inverseOrder = null;
        if (interleave) {
            int[] interleaveOrder = computeInterleaveOrder(pageCounts, tocOffset, reverseEvenFiles);
            inverseOrder = new int[interleaveOrder.length];
            for (int newIdx = 0; newIdx < interleaveOrder.length; newIdx++) {
                inverseOrder[interleaveOrder[newIdx]] = newIdx;
            }
        }

        if (generateToc) {
            if (interleave) {
                int tocPageCount = 0;
                for (int i = 0; i < tocOffset && i < pageCounts.length; i++) {
                    tocPageCount += pageCounts[i];
                }
                int interleavedOffset = 0;
                for (int i = 0; i < files.length; i++) {
                    builder.add(getTocTitle(files[i], i), tocPageCount + interleavedOffset);
                    if (pageCounts[i + tocOffset] > 0) {
                        interleavedOffset++;
                    }
                }
            } else {
                for (int i = 0; i < files.length; i++) {
                    builder.add(getTocTitle(files[i], i), pageOffsets[i + tocOffset]);
                }
            }
        }

        for (int i = 0; i < sourceBookmarks.size(); i++) {
            int offset = pageOffsets[i];
            for (Bookmark bm : sourceBookmarks.get(i)) {
                addBookmarkFlat(builder, bm, offset, inverseOrder);
            }
        }

        return builder.build();
    }

    private void addBookmarkFlat(
            BookmarkTree.Builder builder, Bookmark root, int offset, int[] inverseOrder) {
        final int maxNodes = 100_000;
        java.util.Deque<Bookmark> stack = new java.util.ArrayDeque<>();
        java.util.Set<Bookmark> visited =
                java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<>());
        stack.push(root);
        int processed = 0;
        while (!stack.isEmpty() && processed < maxNodes) {
            Bookmark bm = stack.pop();
            if (!visited.add(bm)) {
                continue;
            }
            processed++;
            if (bm.isInternal() && bm.title() != null) {
                int oldIdx = offset + bm.pageIndex();
                int targetIdx =
                        (inverseOrder != null && oldIdx >= 0 && oldIdx < inverseOrder.length)
                                ? inverseOrder[oldIdx]
                                : oldIdx;
                builder.add(bm.title(), targetIdx);
            }
            if (bm.hasChildren()) {
                List<Bookmark> children = bm.children();
                for (int i = children.size() - 1; i >= 0; i--) {
                    stack.push(children.get(i));
                }
            }
        }
        if (processed >= maxNodes) {
            log.warn(
                    "Source bookmark traversal hit {}-node cap; remaining bookmarks dropped",
                    maxNodes);
        }
    }

    private static String getTocTitle(MultipartFile file, int index) {
        String title = GeneralUtils.removeExtension(file.getOriginalFilename());
        if (title == null || title.isBlank()) {
            return "Document " + (index + 1);
        }
        return title;
    }
}
