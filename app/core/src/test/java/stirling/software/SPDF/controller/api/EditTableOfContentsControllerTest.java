package stirling.software.SPDF.controller.api;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

import java.io.File;
import java.io.IOException;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentCatalog;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageTree;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDDocumentOutline;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDOutlineItem;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.ArgumentMatchers;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;

import stirling.software.SPDF.controller.api.EditTableOfContentsController.BookmarkItem;
import stirling.software.SPDF.model.api.EditTableOfContentsRequest;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

@ExtendWith(MockitoExtension.class)
class EditTableOfContentsControllerTest {

    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;

    @Mock private ObjectMapper objectMapper;
    @Mock private TempFileManager tempFileManager;

    @InjectMocks private EditTableOfContentsController editTableOfContentsController;

    private MockMultipartFile mockFile;
    private PDDocument mockDocument;
    private PDDocumentCatalog mockCatalog;
    private PDPageTree mockPages;
    private PDPage mockPage1;
    private PDPage mockPage2;
    private PDDocumentOutline mockOutline;
    private PDOutlineItem mockOutlineItem;

    @BeforeEach
    void setUp() throws Exception {
        lenient()
                .when(tempFileManager.createManagedTempFile(anyString()))
                .thenAnswer(
                        inv -> {
                            File f =
                                    Files.createTempFile("test", inv.<String>getArgument(0))
                                            .toFile();
                            TempFile tf = mock(TempFile.class);
                            lenient().when(tf.getFile()).thenReturn(f);
                            lenient().when(tf.getPath()).thenReturn(f.toPath());
                            return tf;
                        });
        mockFile =
                new MockMultipartFile(
                        "file",
                        "test.pdf",
                        MediaType.APPLICATION_PDF_VALUE,
                        "PDF content".getBytes());
        mockDocument = mock(PDDocument.class);
        mockCatalog = mock(PDDocumentCatalog.class);
        mockPages = mock(PDPageTree.class);
        mockPage1 = mock(PDPage.class);
        mockPage2 = mock(PDPage.class);
        mockOutline = mock(PDDocumentOutline.class);
        mockOutlineItem = mock(PDOutlineItem.class);
    }

    @Test
    void testExtractBookmarks_WithExistingBookmarks_Success() throws Exception {
        // Given
        when(pdfDocumentFactory.load(mockFile)).thenReturn(mockDocument);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);
        when(mockCatalog.getDocumentOutline()).thenReturn(mockOutline);
        when(mockOutline.children()).thenReturn(List.of(mockOutlineItem));

        when(mockOutlineItem.getCOSObject()).thenReturn(new COSDictionary());
        when(mockOutlineItem.getTitle()).thenReturn("Chapter 1");
        when(mockOutlineItem.findDestinationPage(mockDocument)).thenReturn(mockPage1);
        when(mockDocument.getPages()).thenReturn(mockPages);
        when(mockPages.indexOf(mockPage1)).thenReturn(0);
        when(mockOutlineItem.children()).thenReturn(List.of());

        // When
        ResponseEntity<List<Map<String, Object>>> response =
                editTableOfContentsController.extractBookmarks(mockFile);

        // Then
        assertNotNull(response);
        assertNotNull(response.getBody());
        List<Map<String, Object>> result = response.getBody();
        assertEquals(1, result.size());

        Map<String, Object> bookmark = result.get(0);
        assertEquals("Chapter 1", bookmark.get("title"));
        assertEquals(1, bookmark.get("pageNumber")); // 1-based
        assertInstanceOf(List.class, bookmark.get("children"));

        verify(mockDocument).close();
    }

    @Test
    void testExtractBookmarks_NoOutline_ReturnsEmptyList() throws Exception {
        // Given
        when(pdfDocumentFactory.load(mockFile)).thenReturn(mockDocument);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);
        when(mockCatalog.getDocumentOutline()).thenReturn(null);

        // When
        ResponseEntity<List<Map<String, Object>>> response =
                editTableOfContentsController.extractBookmarks(mockFile);

        // Then
        assertNotNull(response);
        assertNotNull(response.getBody());
        List<Map<String, Object>> result = response.getBody();
        assertTrue(result.isEmpty());
        verify(mockDocument).close();
    }

    @Test
    void testExtractBookmarks_WithNestedBookmarks_Success() throws Exception {
        // Given
        PDOutlineItem childItem = mock(PDOutlineItem.class);

        when(pdfDocumentFactory.load(mockFile)).thenReturn(mockDocument);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);
        when(mockCatalog.getDocumentOutline()).thenReturn(mockOutline);
        when(mockOutline.children()).thenReturn(List.of(mockOutlineItem));

        // Parent bookmark
        when(mockOutlineItem.getCOSObject()).thenReturn(new COSDictionary());
        when(mockOutlineItem.getTitle()).thenReturn("Chapter 1");
        when(mockOutlineItem.findDestinationPage(mockDocument)).thenReturn(mockPage1);
        when(mockDocument.getPages()).thenReturn(mockPages);
        when(mockPages.indexOf(mockPage1)).thenReturn(0);
        when(mockOutlineItem.children()).thenReturn(List.of(childItem));

        // Child bookmark
        when(childItem.getCOSObject()).thenReturn(new COSDictionary());
        when(childItem.getTitle()).thenReturn("Section 1.1");
        when(childItem.findDestinationPage(mockDocument)).thenReturn(mockPage2);
        when(mockPages.indexOf(mockPage2)).thenReturn(1);
        when(childItem.children()).thenReturn(List.of());

        // When
        ResponseEntity<List<Map<String, Object>>> response =
                editTableOfContentsController.extractBookmarks(mockFile);

        // Then
        assertNotNull(response);
        assertNotNull(response.getBody());
        List<Map<String, Object>> result = response.getBody();
        assertEquals(1, result.size());

        Map<String, Object> parentBookmark = result.get(0);
        assertEquals("Chapter 1", parentBookmark.get("title"));
        assertEquals(1, parentBookmark.get("pageNumber"));

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> children =
                (List<Map<String, Object>>) parentBookmark.get("children");
        assertEquals(1, children.size());

        Map<String, Object> childBookmark = children.get(0);
        assertEquals("Section 1.1", childBookmark.get("title"));
        assertEquals(2, childBookmark.get("pageNumber"));

        verify(mockDocument).close();
    }

    @Test
    void testExtractBookmarks_KeepsItemWhenDestinationIsMalformed() throws Exception {
        when(pdfDocumentFactory.load(mockFile)).thenReturn(mockDocument);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);
        when(mockCatalog.getDocumentOutline()).thenReturn(mockOutline);
        when(mockOutline.children()).thenReturn(List.of(mockOutlineItem));
        when(mockOutlineItem.getCOSObject()).thenReturn(new COSDictionary());
        when(mockOutlineItem.getTitle()).thenReturn("Chapter 1");
        when(mockOutlineItem.findDestinationPage(mockDocument))
                .thenThrow(new IOException("bad destination array"));
        when(mockOutlineItem.children()).thenReturn(List.of());

        ResponseEntity<List<Map<String, Object>>> response =
                editTableOfContentsController.extractBookmarks(mockFile);

        assertNotNull(response.getBody());
        assertEquals(1, response.getBody().size());
        assertEquals("Chapter 1", response.getBody().get(0).get("title"));
        assertEquals(1, response.getBody().get(0).get("pageNumber"));
    }

    @Test
    void testExtractBookmarks_TerminatesOnCyclicNextAndFirstLinks() throws Exception {
        try (PDDocument realDoc = new PDDocument()) {
            PDPage page = new PDPage();
            realDoc.addPage(page);

            PDDocumentOutline outline = new PDDocumentOutline();
            PDOutlineItem first = new PDOutlineItem();
            first.setTitle("Chapter 1");
            first.setDestination(page);
            PDOutlineItem second = new PDOutlineItem();
            second.setTitle("Chapter 2");
            second.setDestination(page);
            outline.addLast(first);
            outline.addLast(second);
            second.getCOSObject().setItem(COSName.NEXT, first.getCOSObject());
            first.getCOSObject().setItem(COSName.FIRST, first.getCOSObject());
            realDoc.getDocumentCatalog().setDocumentOutline(outline);

            when(pdfDocumentFactory.load(mockFile)).thenReturn(realDoc);

            ResponseEntity<List<Map<String, Object>>> response =
                    assertTimeoutPreemptively(
                            Duration.ofSeconds(2),
                            () -> editTableOfContentsController.extractBookmarks(mockFile));

            assertNotNull(response.getBody());
            assertEquals(2, response.getBody().size());
            assertEquals("Chapter 1", response.getBody().get(0).get("title"));
            assertEquals("Chapter 2", response.getBody().get(1).get("title"));
        }
    }

    @Test
    void testExtractBookmarks_OrphanDestinationPage_UsesPageOne() throws Exception {
        when(pdfDocumentFactory.load(mockFile)).thenReturn(mockDocument);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);
        when(mockCatalog.getDocumentOutline()).thenReturn(mockOutline);
        when(mockOutline.children()).thenReturn(List.of(mockOutlineItem));
        when(mockOutlineItem.getCOSObject()).thenReturn(new COSDictionary());
        when(mockOutlineItem.getTitle()).thenReturn("Orphan");
        when(mockOutlineItem.findDestinationPage(mockDocument)).thenReturn(mockPage1);
        when(mockDocument.getPages()).thenReturn(mockPages);
        when(mockPages.indexOf(mockPage1)).thenReturn(-1);
        when(mockOutlineItem.children()).thenReturn(List.of());

        ResponseEntity<List<Map<String, Object>>> response =
                editTableOfContentsController.extractBookmarks(mockFile);

        assertNotNull(response.getBody());
        assertEquals(1, response.getBody().size());
        assertEquals(1, response.getBody().get(0).get("pageNumber"));
    }

    @Test
    void testExtractBookmarks_PageNotFound_UsesPageOne() throws Exception {
        // Given
        when(pdfDocumentFactory.load(mockFile)).thenReturn(mockDocument);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);
        when(mockCatalog.getDocumentOutline()).thenReturn(mockOutline);
        when(mockOutline.children()).thenReturn(List.of(mockOutlineItem));

        when(mockOutlineItem.getCOSObject()).thenReturn(new COSDictionary());
        when(mockOutlineItem.getTitle()).thenReturn("Chapter 1");
        when(mockOutlineItem.findDestinationPage(mockDocument)).thenReturn(null); // Page not found
        when(mockOutlineItem.children()).thenReturn(List.of());

        // When
        ResponseEntity<List<Map<String, Object>>> response =
                editTableOfContentsController.extractBookmarks(mockFile);

        // Then
        assertNotNull(response);
        assertNotNull(response.getBody());
        List<Map<String, Object>> result = response.getBody();
        assertEquals(1, result.size());

        Map<String, Object> bookmark = result.get(0);
        assertEquals("Chapter 1", bookmark.get("title"));
        assertEquals(1, bookmark.get("pageNumber")); // Default to page 1

        verify(mockDocument).close();
    }

    @Test
    void testEditTableOfContents_Success() throws Exception {
        // Given
        EditTableOfContentsRequest request = new EditTableOfContentsRequest();
        request.setFileInput(mockFile);
        request.setBookmarkData("[{\"title\":\"Chapter 1\",\"pageNumber\":1,\"children\":[]}]");
        request.setReplaceExisting(true);

        List<BookmarkItem> bookmarks = new ArrayList<>();
        BookmarkItem bookmark = new BookmarkItem();
        bookmark.setTitle("Chapter 1");
        bookmark.setPageNumber(1);
        bookmark.setChildren(new ArrayList<>());
        bookmarks.add(bookmark);

        when(pdfDocumentFactory.load(mockFile)).thenReturn(mockDocument);
        when(objectMapper.readValue(
                        eq(request.getBookmarkData()),
                        ArgumentMatchers.<TypeReference<List<BookmarkItem>>>any()))
                .thenReturn(bookmarks);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);
        when(mockDocument.getNumberOfPages()).thenReturn(5);
        when(mockDocument.getPage(0)).thenReturn(mockPage1);

        lenient()
                .doAnswer(
                        inv -> {
                            File f = inv.getArgument(0);
                            java.nio.file.Files.write(f.toPath(), "mock pdf".getBytes());
                            return null;
                        })
                .when(mockDocument)
                .save(any(File.class));

        // When
        ResponseEntity<Resource> result =
                editTableOfContentsController.editTableOfContents(request);

        // Then
        assertNotNull(result);
        assertNotNull(result.getBody());

        ArgumentCaptor<PDDocumentOutline> outlineCaptor =
                ArgumentCaptor.forClass(PDDocumentOutline.class);
        verify(mockCatalog).setDocumentOutline(outlineCaptor.capture());

        PDDocumentOutline capturedOutline = outlineCaptor.getValue();
        assertNotNull(capturedOutline);

        verify(mockDocument).close();
    }

    @Test
    void testEditTableOfContents_WithNestedBookmarks_Success() throws Exception {
        // Given
        EditTableOfContentsRequest request = new EditTableOfContentsRequest();
        request.setFileInput(mockFile);

        String bookmarkJson =
                "[{\"title\":\"Chapter 1\",\"pageNumber\":1,\"children\":[{\"title\":\"Section"
                        + " 1.1\",\"pageNumber\":2,\"children\":[]}]}]";
        request.setBookmarkData(bookmarkJson);

        List<BookmarkItem> bookmarks = new ArrayList<>();
        BookmarkItem parentBookmark = new BookmarkItem();
        parentBookmark.setTitle("Chapter 1");
        parentBookmark.setPageNumber(1);

        BookmarkItem childBookmark = new BookmarkItem();
        childBookmark.setTitle("Section 1.1");
        childBookmark.setPageNumber(2);
        childBookmark.setChildren(new ArrayList<>());

        List<BookmarkItem> children = new ArrayList<>();
        children.add(childBookmark);
        parentBookmark.setChildren(children);
        bookmarks.add(parentBookmark);

        when(pdfDocumentFactory.load(mockFile)).thenReturn(mockDocument);
        when(objectMapper.readValue(
                        eq(bookmarkJson),
                        ArgumentMatchers.<TypeReference<List<BookmarkItem>>>any()))
                .thenReturn(bookmarks);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);
        when(mockDocument.getNumberOfPages()).thenReturn(5);
        when(mockDocument.getPage(0)).thenReturn(mockPage1);
        when(mockDocument.getPage(1)).thenReturn(mockPage2);

        lenient()
                .doAnswer(
                        inv -> {
                            File f = inv.getArgument(0);
                            java.nio.file.Files.write(f.toPath(), "mock pdf".getBytes());
                            return null;
                        })
                .when(mockDocument)
                .save(any(File.class));

        // When
        ResponseEntity<Resource> result =
                editTableOfContentsController.editTableOfContents(request);

        // Then
        assertNotNull(result);
        verify(mockCatalog).setDocumentOutline(any(PDDocumentOutline.class));
        verify(mockDocument).close();
    }

    @Test
    void testEditTableOfContents_PageNumberBounds_ClampsValues() throws Exception {
        // Given
        EditTableOfContentsRequest request = new EditTableOfContentsRequest();
        request.setFileInput(mockFile);
        request.setBookmarkData(
                "[{\"title\":\"Chapter 1\",\"pageNumber\":-5,\"children\":[]},{\"title\":\"Chapter"
                        + " 2\",\"pageNumber\":100,\"children\":[]}]");

        List<BookmarkItem> bookmarks = new ArrayList<>();

        BookmarkItem bookmark1 = new BookmarkItem();
        bookmark1.setTitle("Chapter 1");
        bookmark1.setPageNumber(-5); // Negative page number
        bookmark1.setChildren(new ArrayList<>());

        BookmarkItem bookmark2 = new BookmarkItem();
        bookmark2.setTitle("Chapter 2");
        bookmark2.setPageNumber(100); // Page number exceeds document pages
        bookmark2.setChildren(new ArrayList<>());

        bookmarks.add(bookmark1);
        bookmarks.add(bookmark2);

        when(pdfDocumentFactory.load(mockFile)).thenReturn(mockDocument);
        when(objectMapper.readValue(
                        eq(request.getBookmarkData()),
                        ArgumentMatchers.<TypeReference<List<BookmarkItem>>>any()))
                .thenReturn(bookmarks);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);
        when(mockDocument.getNumberOfPages()).thenReturn(5);
        when(mockDocument.getPage(0)).thenReturn(mockPage1); // For negative page number
        when(mockDocument.getPage(4)).thenReturn(mockPage2); // For page number exceeding bounds

        lenient()
                .doAnswer(
                        inv -> {
                            File f = inv.getArgument(0);
                            java.nio.file.Files.write(f.toPath(), "mock pdf".getBytes());
                            return null;
                        })
                .when(mockDocument)
                .save(any(File.class));

        // When
        ResponseEntity<Resource> result =
                editTableOfContentsController.editTableOfContents(request);

        // Then
        assertNotNull(result);
        verify(mockDocument).getPage(0); // Clamped to first page
        verify(mockDocument).getPage(4); // Clamped to last page
        verify(mockDocument).close();
    }

    @Test
    void testCreateOutlineItem_ValidPageNumber_Success() throws Exception {
        // Given
        BookmarkItem bookmark = new BookmarkItem();
        bookmark.setTitle("Test Chapter");
        bookmark.setPageNumber(3);

        when(mockDocument.getNumberOfPages()).thenReturn(5);
        when(mockDocument.getPage(2)).thenReturn(mockPage1); // 0-indexed

        // When
        Method createOutlineItemMethod =
                EditTableOfContentsController.class.getDeclaredMethod(
                        "createOutlineItem", PDDocument.class, BookmarkItem.class);
        createOutlineItemMethod.setAccessible(true);
        PDOutlineItem result =
                (PDOutlineItem)
                        createOutlineItemMethod.invoke(
                                editTableOfContentsController, mockDocument, bookmark);

        // Then
        assertNotNull(result);
        verify(mockDocument).getPage(2);
    }

    @Test
    void testBookmarkItem_GettersAndSetters() {
        // Given
        BookmarkItem bookmark = new BookmarkItem();
        List<BookmarkItem> children = new ArrayList<>();

        // When
        bookmark.setTitle("Test Title");
        bookmark.setPageNumber(5);
        bookmark.setChildren(children);

        // Then
        assertEquals("Test Title", bookmark.getTitle());
        assertEquals(5, bookmark.getPageNumber());
        assertEquals(children, bookmark.getChildren());
    }

    @Test
    void testEditTableOfContents_IOExceptionDuringLoad_ThrowsException() throws Exception {
        // Given
        EditTableOfContentsRequest request = new EditTableOfContentsRequest();
        request.setFileInput(mockFile);

        when(pdfDocumentFactory.load(mockFile))
                .thenThrow(new RuntimeException("Failed to load PDF"));

        // When & Then
        assertThrows(
                RuntimeException.class,
                () -> editTableOfContentsController.editTableOfContents(request));
    }

    @Test
    void testExtractBookmarks_IOExceptionDuringLoad_ThrowsException() throws Exception {
        // Given
        when(pdfDocumentFactory.load(mockFile))
                .thenThrow(new RuntimeException("Failed to load PDF"));

        // When & Then
        assertThrows(
                RuntimeException.class,
                () -> editTableOfContentsController.extractBookmarks(mockFile));
    }
}
