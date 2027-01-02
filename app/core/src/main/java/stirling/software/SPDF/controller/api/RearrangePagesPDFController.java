package stirling.software.SPDF.controller.api;

import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Deque;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Set;

import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageTree;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.SortTypes;
import stirling.software.SPDF.model.api.PDFWithPageNums;
import stirling.software.SPDF.model.api.general.RearrangePagesRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.GeneralApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.FormUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;

@GeneralApi
@Slf4j
@RequiredArgsConstructor
public class RearrangePagesPDFController {

    // The new page order is built in full before any page is copied
    private static final int MAX_OUTPUT_PAGES = 100_000;

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/remove-pages",
            resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Remove pages from a PDF file",
            description =
                    "This endpoint removes specified pages from a given PDF file. Users can provide"
                            + " a comma-separated list of page numbers or ranges to delete.")
    public ResponseEntity<Resource> deletePages(@ModelAttribute PDFWithPageNums request)
            throws IOException {

        MultipartFile pdfFile = request.getFileInput();
        String pagesToDelete = request.getPageNumbers();

        try (PDDocument document = pdfDocumentFactory.load(pdfFile)) {
            requireValidPageTree(document);

            GeneralUtils.requireValidPageSelection(pagesToDelete, document.getNumberOfPages());
            // Split the page order string into an array of page numbers or range of numbers
            String[] pageOrderArr = pagesToDelete.split(",");

            List<Integer> pagesToRemove =
                    GeneralUtils.parsePageList(pageOrderArr, document.getNumberOfPages(), false);
            // pageNumbers defaults to "all", which here would delete the whole document.
            if (new HashSet<>(pagesToRemove).size() >= document.getNumberOfPages()) {
                throw ExceptionUtils.createIllegalArgumentException(
                        "error.invalidArgument",
                        "Invalid argument: {0}",
                        "pageNumbers must list the pages to remove and leave at least one page");
            }

            Collections.sort(pagesToRemove);

            for (int i = pagesToRemove.size() - 1; i >= 0; i--) {
                int pageIndex = pagesToRemove.get(i);
                document.removePage(pageIndex);
            }
            FormUtils.pruneOrphanedFormFields(document);
            return WebResponseUtils.pdfDocToWebResponse(
                    document,
                    GeneralUtils.generateFilename(pdfFile.getOriginalFilename(), ".pdf"),
                    tempFileManager);
        }
    }

    private List<Integer> removeFirst(int totalPages) {
        if (totalPages <= 1) return new ArrayList<>();
        List<Integer> newPageOrder = new ArrayList<>();
        for (int i = 2; i <= totalPages; i++) {
            newPageOrder.add(i - 1);
        }
        return newPageOrder;
    }

    private List<Integer> removeLast(int totalPages) {
        if (totalPages <= 1) return new ArrayList<>();
        List<Integer> newPageOrder = new ArrayList<>();
        for (int i = 1; i < totalPages; i++) {
            newPageOrder.add(i - 1);
        }
        return newPageOrder;
    }

    private List<Integer> removeFirstAndLast(int totalPages) {
        if (totalPages <= 2) return new ArrayList<>();
        List<Integer> newPageOrder = new ArrayList<>();
        for (int i = 2; i < totalPages; i++) {
            newPageOrder.add(i - 1);
        }
        return newPageOrder;
    }

    private List<Integer> reverseOrder(int totalPages) {
        List<Integer> newPageOrder = new ArrayList<>();
        for (int i = totalPages; i >= 1; i--) {
            newPageOrder.add(i - 1);
        }
        return newPageOrder;
    }

    private List<Integer> duplexSort(int totalPages) {
        List<Integer> newPageOrder = new ArrayList<>();
        int half = (totalPages + 1) / 2; // This ensures proper behavior with odd numbers of pages
        for (int i = 1; i <= half; i++) {
            newPageOrder.add(i - 1);
            if (i <= totalPages - half) { // Avoid going out of bounds
                newPageOrder.add(totalPages - i);
            }
        }
        return newPageOrder;
    }

    private List<Integer> bookletSort(int totalPages) {
        List<Integer> newPageOrder = new ArrayList<>();
        for (int i = 0; i < totalPages / 2; i++) {
            newPageOrder.add(i);
            newPageOrder.add(totalPages - i - 1);
        }
        if (totalPages % 2 == 1) newPageOrder.add(totalPages / 2);
        return newPageOrder;
    }

    private List<Integer> sideStitchBooklet(int totalPages) {
        List<Integer> newPageOrder = new ArrayList<>();
        for (int i = 0; i < (totalPages + 3) / 4; i++) {
            int begin = i * 4;
            newPageOrder.add(Math.min(begin + 3, totalPages - 1));
            newPageOrder.add(Math.min(begin, totalPages - 1));
            newPageOrder.add(Math.min(begin + 1, totalPages - 1));
            newPageOrder.add(Math.min(begin + 2, totalPages - 1));
        }
        return newPageOrder;
    }

    private List<Integer> oddEvenSplit(int totalPages) {
        List<Integer> newPageOrder = new ArrayList<>();
        for (int i = 1; i <= totalPages; i += 2) {
            newPageOrder.add(i - 1);
        }
        for (int i = 2; i <= totalPages; i += 2) {
            newPageOrder.add(i - 1);
        }
        return newPageOrder;
    }

    private List<Integer> oddEvenMerge(int totalPages) {
        // Inverse of oddEvenSplit: interleave the second half of the document
        // back between the first half (0, half, 1, half+1, ...).
        List<Integer> newPageOrder = new ArrayList<>();
        int half = (totalPages + 1) / 2;
        for (int i = 0; i < half; i++) {
            newPageOrder.add(i);
            if (i + half < totalPages) {
                newPageOrder.add(i + half);
            }
        }
        return newPageOrder;
    }

    private List<Integer> duplicate(int totalPages, String pageOrder) {
        List<Integer> newPageOrder = new ArrayList<>();
        int duplicateCount;

        try {
            // Parse the duplicate count from pageOrder
            duplicateCount =
                    pageOrder != null && !pageOrder.isEmpty()
                            ? Integer.parseInt(pageOrder.trim())
                            : 2; // Default to 2 if not specified
        } catch (NumberFormatException e) {
            log.error("Invalid duplicate count specified", e);
            duplicateCount = 2; // Default to 2 if invalid input
        }

        // Validate duplicate count
        if (duplicateCount < 1) {
            duplicateCount = 2; // Default to 2 if invalid input
        }
        int maxDuplicateCount = Math.max(100, totalPages * 3);
        if (duplicateCount > maxDuplicateCount) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalidFormat",
                    "Invalid {0} format: {1}",
                    "duplicateCount",
                    "must not exceed " + maxDuplicateCount);
        }
        if ((long) totalPages * duplicateCount > MAX_OUTPUT_PAGES) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalidArgument",
                    "Invalid argument: {0}",
                    "duplicating would produce more than " + MAX_OUTPUT_PAGES + " pages");
        }

        // For each page in the document
        for (int pageNum = 0; pageNum < totalPages; pageNum++) {
            // Add the current page index duplicateCount times
            for (int dupCount = 0; dupCount < duplicateCount; dupCount++) {
                newPageOrder.add(pageNum);
            }
        }

        return newPageOrder;
    }

    private List<Integer> processSortTypes(String sortTypes, int totalPages, String pageOrder) {
        SortTypes mode;
        try {
            mode = SortTypes.valueOf(sortTypes.toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException e) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalidArgument",
                    "Invalid argument: {0}",
                    "customMode must be one of " + Arrays.toString(SortTypes.values()));
        }
        return switch (mode) {
            case REVERSE_ORDER -> reverseOrder(totalPages);
            case DUPLEX_SORT -> duplexSort(totalPages);
            case BOOKLET_SORT -> bookletSort(totalPages);
            case SIDE_STITCH_BOOKLET_SORT -> sideStitchBooklet(totalPages);
            case ODD_EVEN_SPLIT -> oddEvenSplit(totalPages);
            case ODD_EVEN_MERGE -> oddEvenMerge(totalPages);
            case REMOVE_FIRST -> removeFirst(totalPages);
            case REMOVE_LAST -> removeLast(totalPages);
            case REMOVE_FIRST_AND_LAST -> removeFirstAndLast(totalPages);
            case DUPLICATE -> duplicate(totalPages, pageOrder);
            default ->
                    throw ExceptionUtils.createIllegalArgumentException(
                            "error.invalidFormat",
                            "Invalid {0} format: {1}",
                            "custom mode",
                            "unsupported");
        };
    }

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/rearrange-pages",
            resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary =
                    "Extract, reorder or duplicate pages: pageNumbers = pages to keep in order"
                            + " ('3-7' extracts 3-7), or customMode",
            description =
                    "Builds the output from pageNumbers, in the order given: '3-7' keeps only pages"
                            + " 3 to 7, '3,1,2' keeps pages 3, 1 and 2 in that order, and pages not"
                            + " listed are dropped (a page listed twice is kept once). Or set"
                            + " customMode to a preset such as REVERSE_ORDER, DUPLEX_SORT or"
                            + " REMOVE_FIRST; with DUPLICATE, pageNumbers is how many copies of"
                            + " each page to make.")
    public ResponseEntity<Resource> rearrangePages(@ModelAttribute RearrangePagesRequest request)
            throws IOException {
        MultipartFile pdfFile = request.getFileInput();
        String pageOrder = request.getPageNumbers();
        String sortType = request.getCustomMode();
        try {
            // Load the input PDF with proper resource management
            try (PDDocument document = pdfDocumentFactory.load(pdfFile)) {
                requireValidPageTree(document);

                // Split the page order string into an array of page numbers or range of numbers
                String[] pageOrderArr = pageOrder != null ? pageOrder.split(",") : new String[0];
                int totalPages = document.getNumberOfPages();
                List<Integer> newPageOrder;
                if (sortType != null
                        && !sortType.isEmpty()
                        && !"custom".equals(sortType.toLowerCase(Locale.ROOT))) {
                    newPageOrder = processSortTypes(sortType, totalPages, pageOrder);
                } else {
                    GeneralUtils.requireValidPageSelection(pageOrder, totalPages);
                    newPageOrder = GeneralUtils.parsePageList(pageOrderArr, totalPages, false);
                }
                log.debug(
                        "Rearranging {} pages into {} output pages",
                        totalPages,
                        newPageOrder.size());

                // Snapshot desired pages before mutating the tree; clone repeats (e.g. DUPLICATE)
                // so each slot is a distinct node, not one PDPage under multiple /Kids.
                List<PDPage> newPages = new ArrayList<>(newPageOrder.size());
                Set<Integer> seenIndices = new HashSet<>();
                for (Integer idx : newPageOrder) {
                    PDPage page = document.getPage(idx);
                    if (!seenIndices.add(idx)) {
                        // Duplicate index: distinct page node sharing content/resources.
                        COSDictionary clonedDict = new COSDictionary();
                        clonedDict.addAll(page.getCOSObject());
                        page = new PDPage(clonedDict);
                    }
                    newPages.add(page);
                }

                // Rearrange in-place on the source document rather than copying pages into a
                // freshly-created PDDocument. Copying pages across documents triggers a PDFBox
                // 3.0.7 compressed-save regression (PDFBOX-6203, fixed for 3.0.8) where shared
                // resource objects (fonts, etc.) imported from the source can be silently
                // dropped from the output, producing pages with "font not found" errors.
                PDPageTree pages = document.getPages();
                for (int i = totalPages - 1; i >= 0; i--) {
                    pages.remove(i);
                }
                for (PDPage page : newPages) {
                    pages.add(page);
                }

                return WebResponseUtils.pdfDocToWebResponse(
                        document,
                        GeneralUtils.generateFilename(pdfFile.getOriginalFilename(), ".pdf"),
                        tempFileManager);
            }
        } catch (IOException e) {
            ExceptionUtils.logException("document rearrangement", e);
            throw e;
        }
    }

    /**
     * Removing a page mutates /Count up the /Parent chain. A cyclic /Parent, /P or /Kids graph
     * makes PDFBox's page-tree traversal loop forever, so reject such trees before any removal.
     */
    private static void requireValidPageTree(PDDocument document) throws IOException {
        PDPageTree pageTree = document.getPages();
        if (pageTree == null) {
            return;
        }
        COSDictionary root = pageTree.getCOSObject();
        if (root == null) {
            return;
        }
        Set<COSDictionary> visited = newIdentitySet();
        Set<COSDictionary> verifiedParents = newIdentitySet();
        Deque<COSDictionary> pending = new ArrayDeque<>();
        pending.push(root);
        while (!pending.isEmpty()) {
            COSDictionary node = pending.pop();
            if (!visited.add(node)) {
                // A page listed twice is shared, not cyclic; releases up to 2.14.0 wrote these.
                if (!node.containsKey(COSName.KIDS)) {
                    continue;
                }
                throw pageTreeCycle();
            }
            verifyParentChain(node, verifiedParents);
            if (node.getDictionaryObject(COSName.KIDS) instanceof COSArray kidsArray) {
                for (int i = 0; i < kidsArray.size(); i++) {
                    if (kidsArray.getObject(i) instanceof COSDictionary kidDictionary) {
                        pending.push(kidDictionary);
                    }
                }
            }
        }
    }

    private static void verifyParentChain(COSDictionary node, Set<COSDictionary> verifiedParents)
            throws IOException {
        COSDictionary parent = parentOf(node);
        if (parent == null || verifiedParents.contains(parent)) {
            verifiedParents.add(node);
            return;
        }
        Set<COSDictionary> path = newIdentitySet();
        path.add(node);
        COSDictionary current = parent;
        while (current != null && !verifiedParents.contains(current)) {
            if (!path.add(current)) {
                throw pageTreeCycle();
            }
            current = parentOf(current);
        }
        verifiedParents.addAll(path);
    }

    private static COSDictionary parentOf(COSDictionary node) {
        return node.getDictionaryObject(COSName.PARENT, COSName.P) instanceof COSDictionary parent
                ? parent
                : null;
    }

    private static Set<COSDictionary> newIdentitySet() {
        return Collections.newSetFromMap(new IdentityHashMap<>());
    }

    private static IOException pageTreeCycle() {
        return ExceptionUtils.createPdfCorruptedException(
                "during page rearrangement", new IOException("Cyclic page tree"));
    }
}
