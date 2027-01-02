package stirling.software.SPDF.controller.api;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;

import stirling.software.SPDF.model.api.PDFWithPageNums;
import stirling.software.SPDF.model.api.general.RearrangePagesRequest;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

@ExtendWith(MockitoExtension.class)
class RearrangePagesPDFControllerTest {

    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @Mock private TempFileManager tempFileManager;

    @InjectMocks private RearrangePagesPDFController controller;

    @BeforeEach
    void setUp() throws Exception {
        lenient()
                .when(tempFileManager.createManagedTempFile(anyString()))
                .thenAnswer(
                        inv -> {
                            File f =
                                    Files.createTempFile("test", inv.<String>getArgument(0))
                                            .toFile();
                            f.deleteOnExit();
                            TempFile tf = mock(TempFile.class);
                            lenient().when(tf.getFile()).thenReturn(f);
                            lenient().when(tf.getPath()).thenReturn(f.toPath());
                            return tf;
                        });
    }

    private MockMultipartFile createMockPdf() {
        return new MockMultipartFile(
                "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, new byte[] {1, 2, 3});
    }

    /** Build a real, in-memory PDDocument with the requested number of blank pages. */
    private PDDocument buildRealPdf(int pageCount) throws IOException {
        PDDocument doc = new PDDocument();
        for (int i = 0; i < pageCount; i++) {
            doc.addPage(new PDPage());
        }
        return doc;
    }

    /**
     * Returns the underlying {@link org.apache.pdfbox.cos.COSDictionary} for each page in document
     * order. PDPageTree returns a fresh PDPage wrapper per get(), so comparing wrappers with
     * assertSame is unreliable - the COSDictionary identity is the stable handle.
     */
    private List<Object> snapshotCosPages(PDDocument doc) {
        List<Object> snapshot = new ArrayList<>();
        for (PDPage p : doc.getPages()) {
            snapshot.add(p.getCOSObject());
        }
        return snapshot;
    }

    private List<Object> reloadAndSnapshot(ResponseEntity<Resource> response) throws IOException {
        try (var in = response.getBody().getInputStream();
                var baos = new ByteArrayOutputStream()) {
            in.transferTo(baos);
            try (PDDocument out = Loader.loadPDF(baos.toByteArray())) {
                return snapshotCosPages(out);
            }
        }
    }

    @Test
    void testDeletePages_Success() throws IOException {
        MockMultipartFile file = createMockPdf();
        PDFWithPageNums request = new PDFWithPageNums();
        request.setFileInput(file);
        request.setPageNumbers("1,3");

        PDDocument mockDoc = mock(PDDocument.class);
        when(pdfDocumentFactory.load(file)).thenReturn(mockDoc);
        when(mockDoc.getNumberOfPages()).thenReturn(5);

        ResponseEntity<Resource> response = controller.deletePages(request);

        assertNotNull(response);
        assertEquals(200, response.getStatusCode().value());
        verify(mockDoc).removePage(2); // page 3 (0-indexed = 2) removed first (descending)
        verify(mockDoc).removePage(0); // page 1 (0-indexed = 0)
    }

    @Test
    void deletePages_outOfRangePageIsAnError() throws IOException {
        MockMultipartFile file = createMockPdf();
        PDFWithPageNums request = new PDFWithPageNums();
        request.setFileInput(file);
        request.setPageNumbers("99");

        PDDocument mockDoc = mock(PDDocument.class);
        when(pdfDocumentFactory.load(file)).thenReturn(mockDoc);
        when(mockDoc.getNumberOfPages()).thenReturn(3);

        IllegalArgumentException e =
                assertThrows(IllegalArgumentException.class, () -> controller.deletePages(request));
        assertTrue(e.getMessage().contains("99"));
        verify(mockDoc, never()).removePage(anyInt());
    }

    @Test
    void pageSelection_acceptsRealPagesAndRejectsTheRest() {
        assertDoesNotThrow(
                () ->
                        stirling.software.common.util.GeneralUtils.requireValidPageSelection(
                                "1,2-3,all,2n+1,2-, 1 - 3 ,1,5,0,0-2", 3));
        // 5 alone matches nothing; "1,5" above is fine because page 1 exists.
        for (String bad : List.of("0", "-1", "not-a-page", "99", "5-9", ",,", "3-2", "5")) {
            assertThrows(
                    IllegalArgumentException.class,
                    () ->
                            stirling.software.common.util.GeneralUtils.requireValidPageSelection(
                                    bad, 3),
                    bad);
        }
    }

    @Test
    void deletePages_refusesToRemoveEveryPage() throws IOException {
        MockMultipartFile file = createMockPdf();
        PDFWithPageNums request = new PDFWithPageNums();
        request.setFileInput(file);
        // pageNumbers omitted: the shared default is "all".

        PDDocument mockDoc = mock(PDDocument.class);
        when(pdfDocumentFactory.load(file)).thenReturn(mockDoc);
        when(mockDoc.getNumberOfPages()).thenReturn(3);

        assertThrows(IllegalArgumentException.class, () -> controller.deletePages(request));
        verify(mockDoc, never()).removePage(anyInt());
    }

    @Test
    void testRearrangePages_ReverseOrder() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("");
        request.setCustomMode("REVERSE_ORDER");

        try (PDDocument realDoc = buildRealPdf(3)) {
            List<Object> originals = snapshotCosPages(realDoc);
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            assertNotNull(response);
            assertEquals(200, response.getStatusCode().value());
            List<Object> finalOrder = reloadAndSnapshot(response);
            assertEquals(3, finalOrder.size());
            // We can no longer compare references after a save/reload, so compare via
            // the in-memory snapshot taken *after* the controller mutated the source.
            List<Object> mutatedSource = snapshotCosPages(realDoc);
            assertSame(originals.get(2), mutatedSource.get(0));
            assertSame(originals.get(1), mutatedSource.get(1));
            assertSame(originals.get(0), mutatedSource.get(2));
        }
    }

    @Test
    void unknownCustomModeIsAClearErrorNamingTheModes() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("");
        request.setCustomMode("SHUFFLE");

        try (PDDocument realDoc = buildRealPdf(3)) {
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            IllegalArgumentException error =
                    assertThrows(
                            IllegalArgumentException.class,
                            () -> controller.rearrangePages(request));
            assertTrue(error.getMessage().contains("REVERSE_ORDER"), error.getMessage());
        }
    }

    @Test
    void testRearrangePages_RemoveFirst() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("");
        request.setCustomMode("REMOVE_FIRST");

        try (PDDocument realDoc = buildRealPdf(3)) {
            List<Object> originals = snapshotCosPages(realDoc);
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            assertNotNull(response);
            List<Object> mutated = snapshotCosPages(realDoc);
            assertEquals(2, mutated.size());
            assertSame(originals.get(1), mutated.get(0));
            assertSame(originals.get(2), mutated.get(1));
        }
    }

    @Test
    void testRearrangePages_RemoveLast() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("");
        request.setCustomMode("REMOVE_LAST");

        try (PDDocument realDoc = buildRealPdf(3)) {
            List<Object> originals = snapshotCosPages(realDoc);
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            assertNotNull(response);
            List<Object> mutated = snapshotCosPages(realDoc);
            assertEquals(2, mutated.size());
            assertSame(originals.get(0), mutated.get(0));
            assertSame(originals.get(1), mutated.get(1));
        }
    }

    @Test
    void testRearrangePages_RemoveFirstAndLast() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("");
        request.setCustomMode("REMOVE_FIRST_AND_LAST");

        try (PDDocument realDoc = buildRealPdf(4)) {
            List<Object> originals = snapshotCosPages(realDoc);
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            assertNotNull(response);
            assertEquals(200, response.getStatusCode().value());
            List<Object> mutated = snapshotCosPages(realDoc);
            assertEquals(2, mutated.size());
            assertSame(originals.get(1), mutated.get(0));
            assertSame(originals.get(2), mutated.get(1));
        }
    }

    @Test
    void testRearrangePages_DuplexSort() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("");
        request.setCustomMode("DUPLEX_SORT");

        try (PDDocument realDoc = buildRealPdf(4)) {
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            assertNotNull(response);
            assertEquals(200, response.getStatusCode().value());
            assertEquals(4, realDoc.getNumberOfPages());
        }
    }

    @Test
    void testRearrangePages_BookletSort() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("");
        request.setCustomMode("BOOKLET_SORT");

        try (PDDocument realDoc = buildRealPdf(4)) {
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            assertNotNull(response);
            assertEquals(200, response.getStatusCode().value());
            assertEquals(4, realDoc.getNumberOfPages());
        }
    }

    @Test
    void testRearrangePages_BookletSort_OddCountKeepsMiddlePage() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("");
        request.setCustomMode("BOOKLET_SORT");

        try (PDDocument realDoc = buildRealPdf(5)) {
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            assertEquals(200, response.getStatusCode().value());
            assertEquals(5, realDoc.getNumberOfPages());
        }
    }

    @Test
    void testRearrangePages_OddEvenSplit() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("");
        request.setCustomMode("ODD_EVEN_SPLIT");

        try (PDDocument realDoc = buildRealPdf(4)) {
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            assertNotNull(response);
            assertEquals(200, response.getStatusCode().value());
            assertEquals(4, realDoc.getNumberOfPages());
        }
    }

    @Test
    void testRearrangePages_OddEvenMerge_EvenPageCount() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("");
        request.setCustomMode("ODD_EVEN_MERGE");

        try (PDDocument realDoc = buildRealPdf(4)) {
            List<Object> originals = snapshotCosPages(realDoc);
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            assertNotNull(response);
            assertEquals(200, response.getStatusCode().value());
            // Inverse of oddEvenSplit: [0, 2, 1, 3] for 4 pages
            List<Object> mutated = snapshotCosPages(realDoc);
            assertEquals(4, mutated.size());
            assertSame(originals.get(0), mutated.get(0));
            assertSame(originals.get(2), mutated.get(1));
            assertSame(originals.get(1), mutated.get(2));
            assertSame(originals.get(3), mutated.get(3));
        }
    }

    @Test
    void testRearrangePages_OddEvenMerge_OddPageCount() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("");
        request.setCustomMode("ODD_EVEN_MERGE");

        try (PDDocument realDoc = buildRealPdf(5)) {
            List<Object> originals = snapshotCosPages(realDoc);
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            assertNotNull(response);
            assertEquals(200, response.getStatusCode().value());
            // Inverse of oddEvenSplit: [0, 3, 1, 4, 2] for 5 pages
            List<Object> mutated = snapshotCosPages(realDoc);
            assertEquals(5, mutated.size());
            assertSame(originals.get(0), mutated.get(0));
            assertSame(originals.get(3), mutated.get(1));
            assertSame(originals.get(1), mutated.get(2));
            assertSame(originals.get(4), mutated.get(3));
            assertSame(originals.get(2), mutated.get(4));
        }
    }

    @Test
    void testRearrangePages_OddEvenSplitThenMerge_RestoresOrder() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest splitRequest = new RearrangePagesRequest();
        splitRequest.setFileInput(file);
        splitRequest.setPageNumbers("");
        splitRequest.setCustomMode("ODD_EVEN_SPLIT");

        // Give each page a distinct MediaBox width so pages are distinguishable after a
        // save/reload round-trip (COSDictionary identity does not survive serialization).
        try (PDDocument realDoc = new PDDocument()) {
            for (int i = 0; i < 5; i++) {
                PDPage page =
                        new PDPage(
                                new org.apache.pdfbox.pdmodel.common.PDRectangle(
                                        100 + i * 10, 200));
                realDoc.addPage(page);
            }
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> splitResponse = controller.rearrangePages(splitRequest);
            assertNotNull(splitResponse);
            assertEquals(200, splitResponse.getStatusCode().value());

            // The split output is a fresh PDF (the controller closed the source doc after
            // saving). Feed those bytes back through a second merge request and verify the
            // original page order is restored (undo guarantee).
            byte[] splitBytes;
            try (var in = splitResponse.getBody().getInputStream();
                    var baos = new ByteArrayOutputStream()) {
                in.transferTo(baos);
                splitBytes = baos.toByteArray();
            }

            MockMultipartFile splitFile =
                    new MockMultipartFile(
                            "fileInput", "split.pdf", MediaType.APPLICATION_PDF_VALUE, splitBytes);
            RearrangePagesRequest mergeRequest = new RearrangePagesRequest();
            mergeRequest.setFileInput(splitFile);
            mergeRequest.setPageNumbers("");
            mergeRequest.setCustomMode("ODD_EVEN_MERGE");

            try (PDDocument splitDoc = Loader.loadPDF(splitBytes)) {
                when(pdfDocumentFactory.load(splitFile)).thenReturn(splitDoc);
                ResponseEntity<Resource> mergeResponse = controller.rearrangePages(mergeRequest);
                assertNotNull(mergeResponse);
                assertEquals(200, mergeResponse.getStatusCode().value());

                // Merge restores the original order: each page's width matches its position.
                List<Float> widths = new ArrayList<>();
                try (var in = mergeResponse.getBody().getInputStream();
                        var baos = new ByteArrayOutputStream()) {
                    in.transferTo(baos);
                    try (PDDocument merged = Loader.loadPDF(baos.toByteArray())) {
                        for (PDPage page : merged.getPages()) {
                            widths.add(page.getMediaBox().getWidth());
                        }
                    }
                }
                assertEquals(List.of(100f, 110f, 120f, 130f, 140f), widths);
            }
        }
    }

    @Test
    void testRearrangePages_OddEvenMerge_SinglePage() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("");
        request.setCustomMode("ODD_EVEN_MERGE");

        try (PDDocument realDoc = buildRealPdf(1)) {
            List<Object> originals = snapshotCosPages(realDoc);
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            assertNotNull(response);
            assertEquals(200, response.getStatusCode().value());
            List<Object> mutated = snapshotCosPages(realDoc);
            assertEquals(1, mutated.size());
            assertSame(originals.get(0), mutated.get(0));
        }
    }

    @Test
    void testRearrangePages_OddEvenMerge_TwoPages() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("");
        request.setCustomMode("ODD_EVEN_MERGE");

        try (PDDocument realDoc = buildRealPdf(2)) {
            List<Object> originals = snapshotCosPages(realDoc);
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            assertNotNull(response);
            assertEquals(200, response.getStatusCode().value());
            List<Object> mutated = snapshotCosPages(realDoc);
            assertEquals(2, mutated.size());
            assertSame(originals.get(0), mutated.get(0));
            assertSame(originals.get(1), mutated.get(1));
        }
    }

    @Test
    void testRearrangePages_CustomPageOrder() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("3,1,2");
        request.setCustomMode("custom");

        try (PDDocument realDoc = buildRealPdf(3)) {
            List<Object> originals = snapshotCosPages(realDoc);
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            assertNotNull(response);
            assertEquals(200, response.getStatusCode().value());
            List<Object> mutated = snapshotCosPages(realDoc);
            assertEquals(3, mutated.size());
            assertSame(originals.get(2), mutated.get(0));
            assertSame(originals.get(0), mutated.get(1));
            assertSame(originals.get(1), mutated.get(2));
        }
    }

    @Test
    void testRearrangePages_Duplicate() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("3");
        request.setCustomMode("DUPLICATE");

        try (PDDocument realDoc = buildRealPdf(2)) {
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            assertNotNull(response);
            // 2 pages * 3 duplicates = 6 final pages
            assertEquals(6, realDoc.getNumberOfPages());
            // Each duplicate must be a distinct page node in the saved output; a shared
            // node under multiple /Kids is an invalid tree readers reject as cyclic.
            List<Object> savedPages = reloadAndSnapshot(response);
            assertEquals(6, savedPages.size());
            assertEquals(6, new HashSet<>(savedPages).size());
        }
    }

    @Test
    void testRearrangePages_DuplicateRejectsTooManyOutputPages() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        // Within the per-page limit (3 x 1000), but 1000 x 101 = 101,000 pages in total
        request.setPageNumbers("101");
        request.setCustomMode("DUPLICATE");

        try (PDDocument realDoc = buildRealPdf(1000)) {
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            IllegalArgumentException e =
                    assertThrows(
                            IllegalArgumentException.class,
                            () -> controller.rearrangePages(request));
            assertTrue(e.getMessage().contains("100000"), e.getMessage());
            assertEquals(1000, realDoc.getNumberOfPages());
        }
    }

    @Test
    void testRearrangePages_UnknownCustomModeIsRejected() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setCustomMode("NOT_A_MODE");

        try (PDDocument realDoc = buildRealPdf(2)) {
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            IllegalArgumentException e =
                    assertThrows(
                            IllegalArgumentException.class,
                            () -> controller.rearrangePages(request));
            assertTrue(e.getMessage().contains("customMode"), e.getMessage());
        }
    }

    @Test
    void testRearrangePages_SideStitchBooklet() throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("");
        request.setCustomMode("SIDE_STITCH_BOOKLET_SORT");

        try (PDDocument realDoc = buildRealPdf(4)) {
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            assertNotNull(response);
            assertEquals(200, response.getStatusCode().value());
            assertEquals(4, realDoc.getNumberOfPages());
        }
    }

    @ParameterizedTest
    @CsvSource({
        "1, 4, '|Page 1||'",
        "4, 4, 'Page 4|Page 1|Page 2|Page 3'",
        "5, 8, 'Page 4|Page 1|Page 2|Page 3||Page 5||'",
        "6, 8, 'Page 4|Page 1|Page 2|Page 3||Page 5|Page 6|'",
        "7, 8, 'Page 4|Page 1|Page 2|Page 3||Page 5|Page 6|Page 7'",
        "8, 8, 'Page 4|Page 1|Page 2|Page 3|Page 8|Page 5|Page 6|Page 7'"
    })
    void sideStitchBooklet_ordersPagesAndPadsWithBlanks(
            int pageCount, int expectedPages, String expectedOrder) throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setPageNumbers("");
        request.setCustomMode("SIDE_STITCH_BOOKLET_SORT");

        PDRectangle bodySize = new PDRectangle(200, 300);
        PDRectangle lastPageSize = new PDRectangle(400, 500);

        try (PDDocument realDoc = buildLabeledPdf(pageCount, bodySize, lastPageSize)) {
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            assertNotNull(response);
            assertEquals(200, response.getStatusCode().value());
            assertEquals(expectedPages, realDoc.getNumberOfPages());

            List<String> expected = List.of(expectedOrder.split("\\|", -1));
            assertEquals(expectedPages, expected.size());

            try (var in = response.getBody().getInputStream();
                    var baos = new ByteArrayOutputStream()) {
                in.transferTo(baos);
                try (PDDocument out = Loader.loadPDF(baos.toByteArray())) {
                    assertEquals(expectedPages, out.getNumberOfPages());
                    PDFTextStripper stripper = new PDFTextStripper();
                    for (int i = 0; i < expectedPages; i++) {
                        stripper.setStartPage(i + 1);
                        stripper.setEndPage(i + 1);
                        String text = stripper.getText(out).trim();
                        assertEquals(expected.get(i), text, "page " + (i + 1));

                        PDPage page = out.getPage(i);
                        if (expected.get(i).isEmpty()) {
                            assertEquals(
                                    lastPageSize.getWidth(), page.getMediaBox().getWidth(), 0.01f);
                            assertEquals(
                                    lastPageSize.getHeight(),
                                    page.getMediaBox().getHeight(),
                                    0.01f);
                        }
                    }
                }
            }
        }
    }

    @ParameterizedTest
    @ValueSource(ints = {0, 90, 180, 270})
    void sideStitchBooklet_blanksCopyLastPageRotationAndCropBox(int rotation) throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setCustomMode("SIDE_STITCH_BOOKLET_SORT");

        PDRectangle mediaBox = new PDRectangle(400, 500);
        PDRectangle cropBox = new PDRectangle(20, 30, 300, 350);

        try (PDDocument realDoc = buildRealPdf(5)) {
            PDPage lastPage = realDoc.getPage(4);
            lastPage.setMediaBox(mediaBox);
            lastPage.setCropBox(cropBox);
            lastPage.setRotation(rotation);
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            ResponseEntity<Resource> response = controller.rearrangePages(request);

            try (var in = response.getBody().getInputStream();
                    PDDocument out = Loader.loadPDF(in.readAllBytes())) {
                assertEquals(8, out.getNumberOfPages());
                for (int blankIndex : new int[] {4, 6, 7}) {
                    PDPage blank = out.getPage(blankIndex);
                    assertEquals(rotation, blank.getRotation());
                    assertArrayEquals(
                            mediaBox.getCOSArray().toFloatArray(),
                            blank.getMediaBox().getCOSArray().toFloatArray());
                    assertArrayEquals(
                            cropBox.getCOSArray().toFloatArray(),
                            blank.getCropBox().getCOSArray().toFloatArray());
                }
            }
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"side_stitch_booklet_sort", "SIDE_\uFB06ITCH_BOOKLET_SORT"})
    void sideStitchBooklet_padsForEveryAcceptedModeSpelling(String mode) throws IOException {
        MockMultipartFile file = createMockPdf();
        RearrangePagesRequest request = new RearrangePagesRequest();
        request.setFileInput(file);
        request.setCustomMode(mode);

        try (PDDocument realDoc = buildRealPdf(6)) {
            when(pdfDocumentFactory.load(file)).thenReturn(realDoc);

            controller.rearrangePages(request);

            assertEquals(8, realDoc.getNumberOfPages());
        }
    }

    private PDDocument buildLabeledPdf(
            int pageCount, PDRectangle bodySize, PDRectangle lastPageSize) throws IOException {
        PDDocument doc = new PDDocument();
        PDType1Font font = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
        for (int i = 1; i <= pageCount; i++) {
            PDRectangle size = i == pageCount ? lastPageSize : bodySize;
            PDPage page = new PDPage(size);
            doc.addPage(page);
            try (PDPageContentStream content = new PDPageContentStream(doc, page)) {
                content.beginText();
                content.setFont(font, 12);
                content.newLineAtOffset(40, 40);
                content.showText("Page " + i);
                content.endText();
            }
        }
        return doc;
    }
}
