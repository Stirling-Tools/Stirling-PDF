package stirling.software.SPDF.controller.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.destination.PDPageFitDestination;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDDocumentOutline;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDOutlineItem;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.PdfMetadataService;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

/**
 * Chapter titles are taken from the PDF's own outline, so they are document content: they can hold
 * path characters and they decide the name of an entry in the returned archive. Precondition: a PDF
 * whose outline has one chapter, split through the form-preserving (PDFBox) writer.
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class SplitPdfByChaptersZipSlipTest {

    private static final String TRAVERSAL_TITLE = "..\\..\\..\\..\\tmp\\sp-zipslip";

    @TempDir Path tempDir;
    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @Mock private PdfMetadataService pdfMetadataService;
    @Mock private TempFileManager tempFileManager;
    @InjectMocks private SplitPdfByChaptersController controller;

    @BeforeEach
    void setUp() throws IOException {
        when(tempFileManager.createTempFile(anyString()))
                .thenAnswer(
                        inv -> {
                            String suffix = inv.getArgument(0);
                            return Files.createTempFile(tempDir, "test", suffix).toFile();
                        });
        lenient()
                .when(pdfDocumentFactory.load(any(File.class)))
                .thenAnswer(inv -> Loader.loadPDF((File) inv.getArgument(0)));
    }

    /** A four-page PDF whose only outline entry carries {@code title}. */
    private File createPdfWithBookmark(String title) throws IOException {
        try (PDDocument doc = new PDDocument()) {
            for (int i = 0; i < 4; i++) {
                doc.addPage(new PDPage(PDRectangle.A4));
            }
            PDDocumentOutline outline = new PDDocumentOutline();
            doc.getDocumentCatalog().setDocumentOutline(outline);
            PDOutlineItem item = new PDOutlineItem();
            item.setTitle(title);
            PDPageFitDestination dest = new PDPageFitDestination();
            dest.setPage(doc.getPage(0));
            item.setDestination(dest);
            outline.addLast(item);

            Path pdfPath = tempDir.resolve("bookmark.pdf");
            doc.save(pdfPath.toFile());
            return pdfPath.toFile();
        }
    }

    private TempFile writeZip(File source, List<Bookmark> chapters) throws Exception {
        Method createZipFile =
                SplitPdfByChaptersController.class.getDeclaredMethod(
                        "createZipFile",
                        File.class,
                        List.class,
                        stirling.software.common.model.PdfMetadata.class,
                        int.class,
                        boolean.class);
        createZipFile.setAccessible(true);
        return (TempFile) createZipFile.invoke(controller, source, chapters, null, 4, true);
    }

    private List<String> entryNames(TempFile zip) throws IOException {
        List<String> names = new ArrayList<>();
        try (ZipInputStream zis =
                new ZipInputStream(new ByteArrayInputStream(Files.readAllBytes(zip.getPath())))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                names.add(entry.getName());
                zis.closeEntry();
            }
        }
        return names;
    }

    @Test
    @DisplayName("A separator in a chapter title becomes an underscore, not a dropped character")
    void chapterTitleSeparatorsBecomeUnderscores() throws Exception {
        File source = createPdfWithBookmark("Input\\Output");

        TempFile zip = writeZip(source, List.of(new Bookmark("Input\\Output", 0, 4)));

        assertThat(entryNames(zip)).containsExactly("0 Input_Output.pdf");
    }

    @Test
    @DisplayName("A chapter title cannot steer a ZIP entry outside the extraction folder")
    void chapterTitleCannotEscapeTheArchive() throws Exception {
        File source = createPdfWithBookmark(TRAVERSAL_TITLE);
        TempFile zip = writeZip(source, List.of(new Bookmark(TRAVERSAL_TITLE, 0, 4)));

        List<String> names = entryNames(zip);
        assertThat(names).isNotEmpty();
        Path extractionFolder = tempDir.resolve("extract");
        assertThat(names)
                .allSatisfy(
                        name -> {
                            // A flat file name: no separator of either kind, so the entry cannot
                            // walk out of the folder the archive is extracted into.
                            assertThat(name).doesNotContain("\\");
                            assertThat(name).doesNotContain("/");
                            assertThat(extractionFolder.resolve(name).normalize().toString())
                                    .startsWith(extractionFolder.toString());
                        });
    }
}
