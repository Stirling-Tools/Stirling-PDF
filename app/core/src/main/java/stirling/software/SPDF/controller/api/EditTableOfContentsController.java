package stirling.software.SPDF.controller.api;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDDocumentOutline;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDOutlineItem;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDOutlineNode;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import jakarta.validation.constraints.NotNull;
import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.Getter;
import lombok.RequiredArgsConstructor;
import lombok.Setter;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.model.api.EditTableOfContentsRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.Resource;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;
import stirling.software.common.web.ResponseEntity;

import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/general")
@Tag(
        name = "General",
        description =
                """
                Page-level PDF editing: split, merge, rotate, crop, rearrange, and scale pages.
                These endpoints handle most daily "I opened a PDF editor just to…" type tasks.

                Typical uses:
                • Split a large PDF into smaller files (by pages, chapters, or size)
                • Merge several PDFs into one report or pack
                • Rotate or reorder pages before sending or archiving
                • Turn a multi-page document into one long scrolling page
                """)
@Slf4j
@RequiredArgsConstructor
public class EditTableOfContentsController {

    private static final int MAX_OUTLINE_DEPTH = 64;

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final ObjectMapper objectMapper;
    private final TempFileManager tempFileManager;

    @POST
    @Path("/extract-bookmarks")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @ToolIO(produces = ToolFormat.JSON)
    @Operation(
            summary = "Extract PDF Bookmarks",
            description = "Extracts bookmarks/table of contents from a PDF document as JSON.")
    public ResponseEntity<List<Map<String, Object>>> extractBookmarks(
            @NotNull @RestForm("file") FileUpload fileUpload) throws Exception {
        MultipartFile file = MultipartFiles.of(fileUpload);
        try (PDDocument document = pdfDocumentFactory.load(file)) {
            PDDocumentOutline outline = document.getDocumentCatalog().getDocumentOutline();

            if (outline == null) {
                log.info("No outline/bookmarks found in PDF");
                return ResponseEntity.ok(new ArrayList<>());
            }

            List<Map<String, Object>> bookmarks = extractBookmarkItems(document, outline);
            return ResponseEntity.ok(bookmarks);
        }
    }

    private List<Map<String, Object>> extractBookmarkItems(
            PDDocument document, PDDocumentOutline outline) throws Exception {
        return processChildren(
                document, outline, Collections.newSetFromMap(new IdentityHashMap<>()), 0);
    }

    /**
     * Outline links come from the file and can form cycles through /Next or /First, so each item is
     * emitted once and nesting is capped.
     */
    private List<Map<String, Object>> processChildren(
            PDDocument document, PDOutlineNode parent, Set<COSDictionary> visited, int depth)
            throws Exception {
        List<Map<String, Object>> children = new ArrayList<>();
        if (depth > MAX_OUTLINE_DEPTH) {
            return children;
        }
        for (PDOutlineItem item : parent.children()) {
            if (!visited.add(item.getCOSObject())) {
                continue;
            }
            Map<String, Object> bookmark = new HashMap<>();
            bookmark.put("title", item.getTitle());

            // 1-based for the UI
            PDPage page = item.findDestinationPage(document);
            bookmark.put("pageNumber", page != null ? document.getPages().indexOf(page) + 1 : 1);

            bookmark.put("children", processChildren(document, item, visited, depth + 1));
            children.add(bookmark);
        }
        return children;
    }

    @POST
    @Path("/edit-table-of-contents")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Edit Table of Contents",
            description = "Add or edit bookmarks/table of contents in a PDF document.")
    public ResponseEntity<Resource> editTableOfContents(
            @BeanParam EditTableOfContentsRequest request) throws Exception {
        MultipartFile file = request.getFileInput();

        try (PDDocument document = pdfDocumentFactory.load(file)) {

            // Parse the bookmark data from JSON
            List<BookmarkItem> bookmarks =
                    objectMapper.readValue(
                            request.getBookmarkData(), new TypeReference<List<BookmarkItem>>() {});

            // Create a new document outline
            PDDocumentOutline outline = new PDDocumentOutline();
            document.getDocumentCatalog().setDocumentOutline(outline);

            // Add bookmarks to the outline
            addBookmarksToOutline(document, outline, bookmarks);

            return WebResponseUtils.pdfDocToWebResponse(
                    document,
                    GeneralUtils.generateFilename(file.getOriginalFilename(), ".pdf"),
                    tempFileManager);
        }
    }

    private void addBookmarksToOutline(
            PDDocument document, PDDocumentOutline outline, List<BookmarkItem> bookmarks) {
        for (BookmarkItem bookmark : bookmarks) {
            PDOutlineItem item = createOutlineItem(document, bookmark);
            outline.addLast(item);

            if (bookmark.getChildren() != null && !bookmark.getChildren().isEmpty()) {
                addChildBookmarks(document, item, bookmark.getChildren());
            }
        }
    }

    private void addChildBookmarks(
            PDDocument document, PDOutlineItem parent, List<BookmarkItem> children) {
        for (BookmarkItem child : children) {
            PDOutlineItem item = createOutlineItem(document, child);
            parent.addLast(item);

            if (child.getChildren() != null && !child.getChildren().isEmpty()) {
                addChildBookmarks(document, item, child.getChildren());
            }
        }
    }

    private PDOutlineItem createOutlineItem(PDDocument document, BookmarkItem bookmark) {
        PDOutlineItem item = new PDOutlineItem();
        item.setTitle(bookmark.getTitle());

        // Get the target page - adjust for 0-indexed pages in PDFBox
        int pageIndex = bookmark.getPageNumber() - 1;
        if (pageIndex < 0) {
            pageIndex = 0;
        } else if (pageIndex >= document.getNumberOfPages()) {
            pageIndex = document.getNumberOfPages() - 1;
        }

        PDPage page = document.getPage(pageIndex);
        item.setDestination(page);

        return item;
    }

    // Inner class to represent bookmarks in JSON
    @Setter
    @Getter
    public static class BookmarkItem {
        private String title;
        private int pageNumber;
        private List<BookmarkItem> children = new ArrayList<>();
    }
}
