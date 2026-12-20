package stirling.software.SPDF.service.ocr;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Collection;
import java.util.List;
import java.util.Set;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import stirling.software.SPDF.config.EndpointConfiguration;
import stirling.software.common.configuration.RuntimePathConfig;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.TempFileRegistry;

@ExtendWith(MockitoExtension.class)
class TesseractPdfOcrServiceTest {

    @Mock private NativeTesseractService nativeTesseract;
    @Mock private EndpointConfiguration endpointConfiguration;
    @Mock private RuntimePathConfig runtimePathConfig;
    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;

    @TempDir Path tmp;

    private ApplicationProperties properties;
    private TesseractPdfOcrService service;

    @BeforeEach
    void setUp() {
        properties = new ApplicationProperties();
        properties.getSystem().getTempFileManagement().setBaseTmpDir(tmp.toString());
        properties.getSystem().getTempFileManagement().setPrefix("ocr-seam-");
        service =
                new TesseractPdfOcrService(
                        nativeTesseract,
                        endpointConfiguration,
                        runtimePathConfig,
                        properties,
                        pdfDocumentFactory,
                        new TempFileManager(new TempFileRegistry(), properties));
    }

    private Path tessdata(String... languages) throws IOException {
        Path dir = Files.createDirectories(tmp.resolve("tessdata"));
        for (String language : languages) {
            Files.createFile(dir.resolve(language + ".traineddata"));
        }
        return dir;
    }

    private static Path writePdf(Path path, int pages) throws IOException {
        try (PDDocument document = new PDDocument();
                ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            for (int i = 0; i < pages; i++) {
                document.addPage(new PDPage());
            }
            document.save(out);
            Files.write(path, out.toByteArray());
        }
        return path;
    }

    @Test
    void requiresAnEnabledEngineAndInstalledLanguage() throws IOException {
        Path empty = Files.createDirectories(tmp.resolve("empty-tessdata"));
        Path withEnglish = tessdata("eng");
        when(nativeTesseract.isAvailable()).thenReturn(true);
        when(endpointConfiguration.isGroupEnabled(NativeTesseractService.GROUP)).thenReturn(true);
        when(runtimePathConfig.getTessDataPath())
                .thenReturn(empty.toString(), withEnglish.toString());

        assertFalse(service.isAvailable());
        assertTrue(service.isAvailable());
    }

    @Test
    void ocrDelegatesSelectedPagesAndReturnsOnlyProcessedPages() throws Exception {
        Path tessdata = tessdata("eng");
        when(runtimePathConfig.getTessDataPath()).thenReturn(tessdata.toString());
        properties.getDocparse().setOcrLanguages(List.of("eng"));
        properties.getSystem().setMaxDPI(200);
        Path input = writePdf(tmp.resolve("in.pdf"), 2);
        Path output = tmp.resolve("out.pdf");
        byte[] original = Files.readAllBytes(input);
        when(pdfDocumentFactory.loadForGrowth(any(File.class)))
                .thenAnswer(invocation -> Loader.loadPDF((File) invocation.getArgument(0)));
        when(nativeTesseract.ocrPages(
                        any(Path.class),
                        any(PDDocument.class),
                        anyList(),
                        anyList(),
                        any(OcrOptions.class),
                        anyInt(),
                        any(Path.class)))
                .thenReturn("page one\f[OCR skipped on page 2]");

        Set<Integer> processed = service.ocr(input, output, Set.of(2, 1));

        assertEquals(Set.of(1), processed);
        ArgumentCaptor<Collection<Integer>> indexes = ArgumentCaptor.forClass(Collection.class);
        ArgumentCaptor<OcrOptions> options = ArgumentCaptor.forClass(OcrOptions.class);
        ArgumentCaptor<Integer> dpi = ArgumentCaptor.forClass(Integer.class);
        verify(nativeTesseract)
                .ocrPages(
                        eq(input),
                        any(PDDocument.class),
                        indexes.capture(),
                        eq(List.of("eng")),
                        options.capture(),
                        dpi.capture(),
                        any(Path.class));
        assertEquals(List.of(0, 1), List.copyOf(indexes.getValue()));
        assertTrue(options.getValue().force());
        assertEquals(200, dpi.getValue());
        assertArrayEquals(original, Files.readAllBytes(input));
        try (PDDocument saved = Loader.loadPDF(output.toFile())) {
            assertEquals(2, saved.getNumberOfPages());
        }
    }

    @Test
    void ocrFailsExplicitlyWithoutAnInstalledLanguage() throws IOException {
        Path empty = Files.createDirectories(tmp.resolve("no-languages"));
        when(runtimePathConfig.getTessDataPath()).thenReturn(empty.toString());
        Path input = writePdf(tmp.resolve("in.pdf"), 1);

        assertThrows(
                IOException.class, () -> service.ocr(input, tmp.resolve("out.pdf"), Set.of(1)));
    }
}
