package stirling.software.SPDF.service.ocr;

import java.io.IOException;
import java.nio.file.Path;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.springframework.stereotype.Service;

import lombok.RequiredArgsConstructor;

import stirling.software.SPDF.config.EndpointConfiguration;
import stirling.software.common.configuration.RuntimePathConfig;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.PdfOcrService;
import stirling.software.common.util.TempDirectory;
import stirling.software.common.util.TempFileManager;

/**
 * {@link PdfOcrService} backed by the in-process Tesseract engine. Selected pages are replaced with
 * an OCR text layer over the rendered page, so a broken text layer is dropped rather than
 * duplicated; unselected pages are copied untouched.
 */
@Service
@RequiredArgsConstructor
public class TesseractPdfOcrService implements PdfOcrService {

    // Tesseract's recommended minimum; more pixels cost time without improving recognition
    private static final int OCR_RENDER_DPI = 300;
    private static final String SKIPPED_MARKER = "[OCR skipped on page ";

    private final NativeTesseractService nativeTesseract;
    private final EndpointConfiguration endpointConfiguration;
    private final RuntimePathConfig runtimePathConfig;
    private final ApplicationProperties applicationProperties;
    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    @Override
    public boolean isAvailable() {
        return nativeTesseract != null
                && nativeTesseract.isAvailable()
                && endpointConfiguration.isGroupEnabled(NativeTesseractService.GROUP)
                && !languages().isEmpty();
    }

    @Override
    public Set<Integer> ocr(Path input, Path output, Set<Integer> pages) throws IOException {
        if (pages.isEmpty()) {
            return Set.of();
        }
        List<String> languages = languages();
        if (languages.isEmpty()) {
            throw new IOException("No OCR language pack is installed");
        }
        List<Integer> zeroBased = pages.stream().sorted().map(page -> page - 1).toList();
        OcrOptions options = new OcrOptions(true, false, false, false, false, false);
        try (TempDirectory work = new TempDirectory(tempFileManager);
                PDDocument document = pdfDocumentFactory.loadForGrowth(input.toFile())) {
            String sidecar;
            try {
                sidecar =
                        nativeTesseract.ocrPages(
                                input,
                                document,
                                zeroBased,
                                languages,
                                options,
                                renderDpi(),
                                work.getPath());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IOException("OCR was interrupted", e);
            }
            document.save(output.toFile());
            return processedPages(sidecar, pages);
        }
    }

    private List<String> languages() {
        List<String> installed = OcrLanguages.installed(runtimePathConfig.getTessDataPath());
        if (installed.isEmpty()) {
            return List.of();
        }
        List<String> requested = applicationProperties.getDocparse().getOcrLanguages();
        List<String> selected =
                requested == null
                        ? List.of()
                        : requested.stream().filter(installed::contains).toList();
        if (selected.isEmpty()) {
            selected = installed;
        }
        return OcrLanguages.cjkFirst(selected);
    }

    private int renderDpi() {
        ApplicationProperties.System system = applicationProperties.getSystem();
        return system == null ? OCR_RENDER_DPI : Math.min(OCR_RENDER_DPI, system.getMaxDPI());
    }

    private static Set<Integer> processedPages(String sidecar, Set<Integer> requested) {
        if (sidecar == null) {
            return Set.of();
        }
        String[] pageTexts = sidecar.split("\f", -1);
        Set<Integer> processed = new TreeSet<>();
        for (int page : requested) {
            int index = page - 1;
            if (index >= 0
                    && index < pageTexts.length
                    && !pageTexts[index].startsWith(SKIPPED_MARKER)) {
                processed.add(page);
            }
        }
        return processed;
    }
}
