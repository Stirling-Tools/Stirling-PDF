package stirling.software.SPDF.service.ocr;

import static org.bytedeco.leptonica.global.leptonica.pixDestroy;
import static org.bytedeco.leptonica.global.leptonica.pixGetPixel;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.awt.Color;
import java.awt.Font;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.graphics.PDXObject;
import org.apache.pdfbox.pdmodel.graphics.form.PDFormXObject;
import org.apache.pdfbox.pdmodel.graphics.image.CCITTFactory;
import org.apache.pdfbox.pdmodel.graphics.image.JPEGFactory;
import org.apache.pdfbox.pdmodel.graphics.image.LosslessFactory;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.pdfbox.text.TextPosition;
import org.bytedeco.leptonica.PIX;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import stirling.software.SPDF.config.EndpointConfiguration;
import stirling.software.SPDF.utils.AutoRotateDetection.OsdResult;
import stirling.software.common.configuration.RuntimePathConfig;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.PdfPage;

class NativeTesseractServiceTest {

    @Test
    void emptyTessdataDisablesTheEndpointGroup(@TempDir Path emptyTessdata) {
        EndpointConfiguration endpoints = mock(EndpointConfiguration.class);
        NativeTesseractService service = service(emptyTessdata.toString(), endpoints);

        service.probe();

        assertFalse(service.isAvailable());
        verify(endpoints)
                .disableGroup(
                        NativeTesseractService.GROUP,
                        EndpointConfiguration.DisableReason.DEPENDENCY);
    }

    @Test
    void removingTheTesseractGroupSwitchesTheEngineOff(@TempDir Path tessdata) throws IOException {
        Files.writeString(tessdata.resolve("eng.traineddata"), "placeholder");
        ApplicationProperties properties = new ApplicationProperties();
        properties.getEndpoints().setGroupsToRemove(List.of("tesseract"));
        EndpointConfiguration endpoints = mock(EndpointConfiguration.class);
        NativeTesseractService service = service(properties, tessdata.toString(), endpoints);

        service.probe();

        assertFalse(service.isAvailable());
        verify(endpoints)
                .disableGroup(
                        NativeTesseractService.GROUP,
                        EndpointConfiguration.DisableReason.DEPENDENCY);
    }

    @Test
    void desktopWithNoLanguagesStaysAvailableSoOneCanBeAdded(@TempDir Path tessdata) {
        System.setProperty("STIRLING_PDF_TAURI_MODE", "true");
        try {
            EndpointConfiguration endpoints = mock(EndpointConfiguration.class);
            NativeTesseractService service = service(tessdata.toString(), endpoints);

            service.probe();

            assertEquals(NativeTesseractService.nativesPackaged(), service.isAvailable());
        } finally {
            System.clearProperty("STIRLING_PDF_TAURI_MODE");
        }
    }

    @Test
    void windowsNonAsciiPathsAreNamedRelativeToTheWorkingDirectory(@TempDir Path temp) {
        // fopen on Windows cannot open "C:\Users\José\...", but can open it relative to a working
        // directory inside the same profile.
        Path profile = temp.resolve("Jos\u00e9");
        Path appData = profile.resolve("AppData").resolve("Roaming").resolve("Stirling-PDF");
        Path tessdata = appData.resolve("tessdata");
        Path temporary = profile.resolve("AppData").resolve("Local").resolve("Temp");

        assertEquals("tessdata", NativeTesseractService.nativePath(tessdata, appData, true));
        assertEquals(
                appData.relativize(temporary).toString(),
                NativeTesseractService.nativePath(temporary, appData, true));
        assertEquals(".", NativeTesseractService.nativePath(appData, appData, true));
        // Elsewhere, and for ASCII paths, the absolute path is used as is.
        assertEquals(
                tessdata.toAbsolutePath().toString(),
                NativeTesseractService.nativePath(tessdata, appData, false));
        Path ascii = temp.resolve("ascii");
        assertEquals(
                ascii.toAbsolutePath().toString(),
                NativeTesseractService.nativePath(ascii, appData, true));
        // With no ASCII relative form there is nothing better than the absolute path.
        assertEquals(
                tessdata.toAbsolutePath().toString(),
                NativeTesseractService.nativePath(tessdata, temp.resolve("other"), true));
    }

    @Test
    void workersAreLimitedByMemoryOutsideTheHeap() {
        long gb = 1L << 30;
        long a4 = 2480L * 3508; // A4 at 300 dpi

        // A 4 GB container with a 3 GB heap leaves 1 GB native, half of it for page and model.
        assertEquals(2, NativeTesseractService.workerCount(100, a4, true, 3 * gb, 4 * gb, 8, 1));
        // A roomy desktop is limited by cores.
        assertEquals(8, NativeTesseractService.workerCount(100, a4, true, 2 * gb, 16 * gb, 8, 1));
        // Never fewer than one, even with no memory to spare.
        assertEquals(1, NativeTesseractService.workerCount(100, a4, true, 3 * gb, 3 * gb, 8, 1));
        assertEquals(2, NativeTesseractService.workerCount(2, a4, false, 2 * gb, 16 * gb, 8, 1));
    }

    @Test
    void concurrentJobsShareTheMemoryBudget() {
        long gb = 1L << 30;
        long a4 = 2480L * 3508;

        assertEquals(
                32, NativeTesseractService.workerCount(100, a4, false, 16 * gb, 64 * gb, 32, 1));
        // Four concurrent jobs split the budget instead of each claiming all of it.
        assertEquals(5, NativeTesseractService.workerCount(100, a4, true, 4 * gb, 16 * gb, 16, 4));
    }

    @Test
    void workersStartOnlyWhenNoneIsIdle() throws Exception {
        long deadline = System.nanoTime() + TimeUnit.MINUTES.toNanos(1);
        ThreadPoolExecutor pool = NativeTesseractService.workerPool(4, deadline);
        try {
            // Pages that arrive slower than they are read keep reusing one worker.
            for (int i = 0; i < 5; i++) {
                pool.submit(() -> {}).get();
                Thread.sleep(50); // rendering the next page takes longer than a worker's return
            }
            assertEquals(1, pool.getLargestPoolSize());

            // With every worker busy, the next page waits for one instead of adding a fifth.
            CountDownLatch release = new CountDownLatch(1);
            List<Future<?>> busy = new ArrayList<>();
            for (int i = 0; i < 4; i++)
                busy.add(
                        pool.submit(
                                () -> {
                                    release.await();
                                    return null;
                                }));
            Thread waiting = new Thread(() -> pool.submit(() -> {}));
            waiting.start();
            waiting.join(200);
            assertTrue(waiting.isAlive(), "a fifth page should wait for a free worker");
            release.countDown();
            waiting.join(5_000);
            for (Future<?> f : busy) f.get();
            assertEquals(4, pool.getLargestPoolSize());
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void pdfiumDrawsStraightIntoLeptonica(@TempDir Path dir) throws Exception {
        assumeTrue(NativeTesseractService.nativesPackaged(), "no Leptonica natives here");
        Path file = dir.resolve("red.pdf");
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage(new PDRectangle(72, 72));
            doc.addPage(page);
            try (PDPageContentStream content = new PDPageContentStream(doc, page)) {
                content.setNonStrokingColor(new Color(16, 32, 48));
                content.addRect(0, 0, 36, 72);
                content.fill();
            }
            doc.save(file.toFile());
        }
        try (PdfDocument pdf = PdfDocument.open(file);
                PdfPage page = pdf.page(0)) {
            PIX pix = OcrPageImages.render(page, 72);
            try {
                assertEquals(0x102030, pixel(pix, 10, 36) >>> 8);
                // Unpainted areas stay white rather than transparent black.
                assertEquals(0xffffff, pixel(pix, 60, 36) >>> 8);
                assertEquals(0x102030, OcrPageImages.toImage(pix).getRGB(10, 36) & 0xffffff);
            } finally {
                pixDestroy(pix);
            }
        }
    }

    @Test
    void aModelTesseractCannotLoadFailsEveryAttempt(@TempDir Path tessdata, @TempDir Path work)
            throws Exception {
        assumeTrue(NativeTesseractService.nativesPackaged(), "no Tesseract natives here");
        Files.writeString(tessdata.resolve("eng.traineddata"), "not a model");
        NativeTesseractService service =
                service(tessdata.toString(), mock(EndpointConfiguration.class));
        Path in = work.resolve("in.pdf");
        try (PDDocument blank = new PDDocument()) {
            for (int i = 0; i < 4; i++) blank.addPage(new PDPage(PDRectangle.LETTER));
            blank.save(in.toFile());
        }

        for (int attempt = 0; attempt < 3; attempt++) {
            try (PDDocument doc = Loader.loadPDF(in.toFile())) {
                IOException e =
                        assertThrows(
                                IOException.class,
                                () ->
                                        service.ocrDocument(
                                                in,
                                                doc,
                                                List.of("eng"),
                                                OcrOptions.DEFAULT,
                                                300,
                                                work));
                assertTrue(e.getMessage().contains("could not load languages"), e.getMessage());
            }
        }
    }

    @Test
    void largePagesRenderUnderThePixelCap() {
        PDPage a0 = new PDPage(new PDRectangle(2384, 3370));

        int dpi = NativeTesseractService.pageDpi(a0, 300);

        assertTrue(dpi < 300);
        long pixels = (long) (2384 / 72.0 * dpi) * (long) (3370 / 72.0 * dpi);
        assertTrue(pixels <= NativeTesseractService.MAX_PAGE_PIXELS);
        assertEquals(300, NativeTesseractService.pageDpi(new PDPage(PDRectangle.LETTER), 300));
    }

    @Test
    void replacedScansKeepTheirOwnResolution() throws IOException {
        try (PDDocument doc = new PDDocument()) {
            PDPage scan100 = scanOnlyPage(doc, 850, 1100);
            PDPage scan400 = scanOnlyPage(doc, 3400, 4400);

            // Pages that are not replaced render and write at the OCR resolution.
            assertEquals(
                    new NativeTesseractService.PagePlan(300, 300, 300, false),
                    NativeTesseractService.plan(scan100, 300, 500, false, false));
            // A low scan is read at 300 and written back at its own 100.
            assertEquals(
                    new NativeTesseractService.PagePlan(300, 100, 100, false),
                    NativeTesseractService.plan(scan100, 300, 500, true, false));
            // A fine scan is read and written at its own DPI, up to the configured maximum.
            assertEquals(
                    new NativeTesseractService.PagePlan(400, 400, 400, false),
                    NativeTesseractService.plan(scan400, 300, 500, true, false));
            assertEquals(
                    new NativeTesseractService.PagePlan(350, 350, 400, false),
                    NativeTesseractService.plan(scan400, 300, 350, true, false));
            // Cleaning alone measures the scan, without changing how it renders.
            assertEquals(
                    new NativeTesseractService.PagePlan(300, 300, 100, false),
                    NativeTesseractService.plan(scan100, 300, 500, false, true));
            // A black-and-white scan is written back 1-bit.
            PDPage bilevel200 = new PDPage(PDRectangle.LETTER);
            doc.addPage(bilevel200);
            try (PDPageContentStream content = new PDPageContentStream(doc, bilevel200)) {
                content.drawImage(
                        CCITTFactory.createFromImage(
                                doc, new BufferedImage(1700, 2200, BufferedImage.TYPE_BYTE_BINARY)),
                        0,
                        0,
                        PDRectangle.LETTER.getWidth(),
                        PDRectangle.LETTER.getHeight());
            }
            assertEquals(
                    new NativeTesseractService.PagePlan(300, 200, 200, true),
                    NativeTesseractService.plan(bilevel200, 300, 500, true, false));
        }
    }

    private static PDPage scanOnlyPage(PDDocument doc, int width, int height) throws IOException {
        PDPage page = new PDPage(PDRectangle.LETTER);
        doc.addPage(page);
        try (PDPageContentStream content = new PDPageContentStream(doc, page)) {
            content.drawImage(
                    LosslessFactory.createFromImage(
                            doc, new BufferedImage(width, height, BufferedImage.TYPE_BYTE_GRAY)),
                    0,
                    0,
                    PDRectangle.LETTER.getWidth(),
                    PDRectangle.LETTER.getHeight());
        }
        return page;
    }

    /**
     * Runs real recognition, so it needs this platform's natives on the classpath and
     * TESSDATA_PREFIX pointing at a folder with eng.traineddata; otherwise it is skipped.
     */
    @Nested
    class WithEnglishModel {

        private static final int DPI = 300;
        private static final float PAGE_WIDTH = 612;
        private static final float PAGE_HEIGHT = 792;
        // Where the scanned text starts, in pixels from the displayed top-left at DPI.
        private static final int WORD_X = 300;
        private static final int WORD_BASELINE = 600;
        private static final String[] PARAGRAPH = {
            "The quarterly review found that response times fell",
            "while customer satisfaction rose to ninety percent.",
            "Supplier lead times are still volatile and two depots",
            "need roof repairs before winter. The facilities team",
            "will present costed options at the November meeting.",
            "Invoices are payable within thirty days of the date.",
        };

        private String tessdata;
        private NativeTesseractService service;

        @BeforeEach
        void setUp() {
            tessdata = System.getenv("TESSDATA_PREFIX");
            assumeTrue(
                    tessdata != null && Files.exists(Path.of(tessdata, "eng.traineddata")),
                    "TESSDATA_PREFIX has no eng.traineddata");
            service = service(tessdata, mock(EndpointConfiguration.class));
            service.probe();
            assumeTrue(service.isAvailable(), "Tesseract natives not packaged for this platform");
        }

        @ParameterizedTest
        @ValueSource(ints = {0, 90, 180, 270})
        void textLayerLandsOverTheScannedWords(int rotation, @TempDir Path work) throws Exception {
            Outcome out =
                    run(scannedPage(rotation, 0, "STIRLING OCR WORKS"), OcrOptions.DEFAULT, work);
            assertTrue(out.sidecar().contains("STIRLING"), out.sidecar());

            TextPosition first = firstPositionOf(out.reload(), "STIRLING");
            float pointsPerPixel = 72f / DPI;
            assertEquals(WORD_X * pointsPerPixel, first.getX(), 8, "x of STIRLING");
            assertEquals(WORD_BASELINE * pointsPerPixel, first.getY(), 8, "y of STIRLING");
        }

        @Test
        void pagesWithTextAreSkipped(@TempDir Path work) throws Exception {
            Outcome out = run(digitalPage(), OcrOptions.DEFAULT, work);

            assertEquals("[OCR skipped on page 1]", out.sidecar());
            assertEquals(1, occurrences(text(out.reload()), "DIGITAL"));
        }

        @Test
        void forceKeepsALowResolutionScanAtItsOwnDpi(@TempDir Path work) throws Exception {
            Outcome out =
                    run(
                            lowResolutionScan(100),
                            new OcrOptions(true, false, false, false, false, false),
                            work);

            assertTrue(wordRecall(out.sidecar()) >= 0.9, out.sidecar());
            try (PDDocument doc = out.reload()) {
                assertEquals(850, images(doc.getPage(0).getResources()).get(0).getWidth());
            }
        }

        @Test
        void forceKeepsABlackAndWhiteScanBlackAndWhite(@TempDir Path work) throws Exception {
            Outcome out =
                    run(
                            lowResolutionScan(200, true),
                            new OcrOptions(true, false, false, false, false, false),
                            work);

            assertTrue(wordRecall(out.sidecar()) >= 0.9, out.sidecar());
            try (PDDocument doc = out.reload()) {
                PDImageXObject image = images(doc.getPage(0).getResources()).get(0);
                assertEquals(1700, image.getWidth());
                assertEquals(
                        COSName.JBIG2_DECODE,
                        image.getCOSObject().getDictionaryObject(COSName.FILTER));
                // Black text on white, not the inverse.
                assertTrue(darkShare(image.getImage()) < 0.2, "dark share of the replacement");
            }
        }

        @Test
        void cleanFinalReplacesThePageWithTheCleanedScan(@TempDir Path work) throws Exception {
            OcrOptions cleanFinal = new OcrOptions(false, false, false, false, false, true);
            Outcome out = run(lowResolutionScan(300, false, true), cleanFinal, work);

            assertTrue(wordRecall(out.sidecar()) >= 0.9, out.sidecar());
            try (PDDocument doc = out.reload()) {
                BufferedImage page = images(doc.getPage(0).getResources()).get(0).getImage();
                assertEquals(0, darkPixelsInLowerHalf(page), "dust in the empty half");
            }
        }

        @Test
        void cleanOnlyCleansWhatTesseractReads(@TempDir Path work) throws Exception {
            OcrOptions clean = new OcrOptions(false, false, false, false, true, false);
            Outcome out = run(lowResolutionScan(300, false, true), clean, work);

            assertTrue(wordRecall(out.sidecar()) >= 0.9, out.sidecar());
            try (PDDocument doc = out.reload()) {
                BufferedImage page = images(doc.getPage(0).getResources()).get(0).getImage();
                assertTrue(darkPixelsInLowerHalf(page) > 0, "the page keeps its dust");
            }
        }

        private static long darkPixelsInLowerHalf(BufferedImage page) {
            long dark = 0;
            for (int y = page.getHeight() / 2; y < page.getHeight(); y++) {
                for (int x = 0; x < page.getWidth(); x++) {
                    if ((page.getRGB(x, y) & 0xff) < 128) dark++;
                }
            }
            return dark;
        }

        private PDDocument lowResolutionScan(int dpi) throws IOException {
            return lowResolutionScan(dpi, false);
        }

        private PDDocument lowResolutionScan(int dpi, boolean bilevel) throws IOException {
            return lowResolutionScan(dpi, bilevel, false);
        }

        /**
         * The paragraph scanned at {@code dpi} in 12 pt type, as a JPEG or 1-bit CCITT image, with
         * {@code dusty} adding small dark marks to the empty lower half.
         */
        private PDDocument lowResolutionScan(int dpi, boolean bilevel, boolean dusty)
                throws IOException {
            int width = Math.round(PAGE_WIDTH / 72 * dpi);
            int height = Math.round(PAGE_HEIGHT / 72 * dpi);
            BufferedImage scan = new BufferedImage(width, height, BufferedImage.TYPE_BYTE_GRAY);
            Graphics2D g = scan.createGraphics();
            g.setRenderingHint(
                    RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            g.setColor(Color.WHITE);
            g.fillRect(0, 0, width, height);
            g.setColor(Color.BLACK);
            g.setFont(new Font(Font.SERIF, Font.PLAIN, Math.round(12f / 72 * dpi)));
            for (int i = 0; i < PARAGRAPH.length; i++) {
                g.drawString(PARAGRAPH[i], dpi, dpi + i * Math.round(dpi * 0.25f));
            }
            if (dusty) {
                for (int i = 0; i < 12; i++) {
                    g.fillRect(width * (i + 1) / 14, height * 6 / 10 + (i % 4) * height / 12, 3, 3);
                }
            }
            g.dispose();
            PDDocument document = new PDDocument();
            PDPage page = new PDPage(new PDRectangle(PAGE_WIDTH, PAGE_HEIGHT));
            document.addPage(page);
            try (PDPageContentStream content = new PDPageContentStream(document, page)) {
                content.drawImage(
                        bilevel
                                ? CCITTFactory.createFromImage(document, binary(scan))
                                : JPEGFactory.createFromImage(document, scan, 0.75f, dpi),
                        0,
                        0,
                        PAGE_WIDTH,
                        PAGE_HEIGHT);
            }
            return document;
        }

        private static BufferedImage binary(BufferedImage gray) {
            BufferedImage bw =
                    new BufferedImage(
                            gray.getWidth(), gray.getHeight(), BufferedImage.TYPE_BYTE_BINARY);
            Graphics2D g = bw.createGraphics();
            g.drawImage(gray, 0, 0, null);
            g.dispose();
            return bw;
        }

        @Test
        void forceReplacesTheTextInsteadOfDuplicatingIt(@TempDir Path work) throws Exception {
            Outcome out =
                    run(
                            digitalPage(),
                            new OcrOptions(true, false, false, false, false, false),
                            work);

            assertTrue(out.sidecar().contains("DIGITAL"), out.sidecar());
            try (PDDocument doc = out.reload()) {
                assertEquals(1, occurrences(new PDFTextStripper().getText(doc), "DIGITAL"));
                // Black text on white is stored 1-bit, as OCRmyPDF would, not as a colour JPEG.
                assertEquals(1, images(doc.getPage(0).getResources()).get(0).getBitsPerComponent());
            }
        }

        @Test
        void aFilePdfiumRefusesIsRenderedWithPdfBox(@TempDir Path work) throws Exception {
            // A damaged copy from the Stirling-PDF corpus that PDFBox repairs and pdfium refuses.
            Path in = work.resolve("in.pdf");
            try (InputStream damaged =
                    getClass().getResourceAsStream("/ocr/cr-line-endings-damaged.pdf")) {
                Files.copy(damaged, in);
            }
            try (PDDocument doc = Loader.loadPDF(in.toFile())) {
                String sidecar =
                        service.ocrDocument(
                                in,
                                doc,
                                List.of("eng"),
                                new OcrOptions(true, false, false, false, false, false),
                                DPI,
                                work);
                assertTrue(sidecar.contains("carriage return"), sidecar);
            }
        }

        @Test
        void aPagePdfiumCannotLoadIsRenderedWithPdfBox(@TempDir Path work) throws Exception {
            // From the Stirling-PDF corpus: the page sits in an object stream only the XRefStm
            // cross-reference stream points to, which pdfium does not follow.
            Path in = work.resolve("in.pdf");
            try (InputStream hybrid =
                    getClass().getResourceAsStream("/ocr/hybrid-reference-xrefstm.pdf")) {
                Files.copy(hybrid, in);
            }
            try (PDDocument doc = Loader.loadPDF(in.toFile())) {
                String sidecar =
                        service.ocrDocument(
                                in,
                                doc,
                                List.of("eng"),
                                new OcrOptions(true, false, false, false, false, false),
                                DPI,
                                work);
                assertTrue(sidecar.contains("object stream"), sidecar);
            }
        }

        @Test
        void deskewStraightensSkewedPages(@TempDir Path work) throws Exception {
            Outcome out =
                    run(
                            scannedPage(0, 6, fullPage()),
                            new OcrOptions(false, true, false, false, false, false),
                            work);

            assertTrue(wordRecall(out.sidecar()) >= 0.9, out.sidecar());
            try (PDDocument doc = out.reload()) {
                // The straightened render replaced the original scan.
                assertEquals(1, images(doc.getPage(0).getResources()).size());
                assertEquals(
                        Math.round(PAGE_WIDTH / 72 * DPI),
                        images(doc.getPage(0).getResources()).get(0).getWidth());
            }
        }

        @ParameterizedTest
        @ValueSource(ints = {-6, 4})
        void skewedPagesAreReadWholeOverTheScanAsItIs(int skew, @TempDir Path work)
                throws Exception {
            Outcome out = run(scannedPage(0, skew, fullPage()), OcrOptions.DEFAULT, work);

            // Tesseract alone lost most of a page this far off, and words drawn on a sloped
            // baseline came apart when the layer was extracted.
            assertTrue(wordRecall(text(out.reload())) >= 0.9, out.sidecar());
            try (PDDocument doc = out.reload()) {
                // Only the copy Tesseract read was straightened: the scan itself is untouched.
                assertEquals("png", images(doc.getPage(0).getResources()).get(0).getSuffix());
            }
            // The scan turned about its centre, taking the first line's start with it.
            double turn = Math.toRadians(skew);
            double centreX = PAGE_WIDTH / 72 * DPI / 2;
            double centreY = PAGE_HEIGHT / 72 * DPI / 2;
            double x = 200 - centreX;
            double y = WORD_BASELINE - centreY;
            float pointsPerPixel = 72f / DPI;
            TextPosition first = firstPositionOf(out.reload(), "The");
            assertEquals(
                    (x * Math.cos(turn) - y * Math.sin(turn) + centreX) * pointsPerPixel,
                    first.getX(),
                    8,
                    "x of The");
            assertEquals(
                    (x * Math.sin(turn) + y * Math.cos(turn) + centreY) * pointsPerPixel,
                    first.getY(),
                    8,
                    "y of The");
        }

        @Test
        void rotatePagesTurnsUpsideDownPagesUpright(@TempDir Path work) throws Exception {
            assumeTrue(Files.exists(Path.of(tessdata, "osd.traineddata")), "no osd.traineddata");
            Outcome out =
                    run(
                            scannedPage(0, 180, PARAGRAPH),
                            new OcrOptions(false, false, true, false, false, false),
                            work);

            assertTrue(wordRecall(out.sidecar()) >= 0.9, out.sidecar());
            try (PDDocument doc = out.reload()) {
                assertEquals(180, doc.getPage(0).getRotation());
            }
        }

        @ParameterizedTest
        @ValueSource(ints = {0, 90, 180, 270})
        void reportsTheTurnThatMakesAPageUpright(int rotation) throws Exception {
            assumeTrue(Files.exists(Path.of(tessdata, "osd.traineddata")), "no osd.traineddata");
            try (PDDocument document = scannedPage(0, 0, fullPage())) {
                document.getPage(0).setRotation(rotation);
                BufferedImage page =
                        new PDFRenderer(document).renderImageWithDPI(0, 150, ImageType.GRAY);

                OsdResult verdict = service.detectOrientation(page, 150).orElseThrow();

                assertEquals((360 - rotation) % 360, verdict.rotate());
            }
        }

        @Test
        void removeImagesLeavesOnlyTheTextLayer(@TempDir Path work) throws Exception {
            Outcome out =
                    run(
                            scannedPage(0, 0, PARAGRAPH),
                            new OcrOptions(false, false, false, true, false, false),
                            work);

            try (PDDocument doc = out.reload()) {
                assertTrue(images(doc.getPage(0).getResources()).isEmpty());
                assertTrue(new PDFTextStripper().getText(doc).contains("quarterly"));
            }
        }

        // Pages are applied as they finish, so with force each replacement must still land on
        // its own page.
        @ParameterizedTest
        @ValueSource(booleans = {false, true})
        void parallelPagesComeBackInOrder(boolean force, @TempDir Path work) throws Exception {
            String[] marks = {"ALPHA", "BRAVO", "CHARLIE", "DELTA", "ECHO"};
            PDDocument source = new PDDocument();
            // importPage shares objects with each single-page document, so they stay open until
            // the combined document is saved.
            List<PDDocument> singles = new ArrayList<>();
            Outcome out;
            try {
                for (String mark : marks) {
                    PDDocument single = scannedPage(0, 0, mark + " PAGE");
                    singles.add(single);
                    source.importPage(single.getPage(0));
                }
                out = run(source, new OcrOptions(force, false, false, false, false, false), work);
            } finally {
                for (PDDocument single : singles) single.close();
            }

            String[] pages = out.sidecar().split("\f");
            assertEquals(marks.length, pages.length);
            try (PDDocument doc = out.reload()) {
                PDFTextStripper stripper = new PDFTextStripper();
                for (int i = 0; i < marks.length; i++) {
                    assertTrue(pages[i].contains(marks[i]), pages[i]);
                    stripper.setStartPage(i + 1);
                    stripper.setEndPage(i + 1);
                    String text = stripper.getText(doc);
                    assertTrue(text.contains(marks[i]), text);
                    for (String other : marks) {
                        if (!other.equals(marks[i])) assertFalse(text.contains(other), text);
                    }
                    if (force) assertEquals(1, images(doc.getPage(i).getResources()).size());
                }
            }
        }

        @Test
        void pdfBoxRendersWhenTheParsersDisagreeOnPages(@TempDir Path work) throws Exception {
            // The file handed to pdfium has one page; the document being changed has two.
            Path onePage = work.resolve("one.pdf");
            try (PDDocument single = scannedPage(0, 0, "STIRLING OCR WORKS")) {
                single.save(onePage.toFile());
            }
            try (PDDocument alpha = scannedPage(0, 0, "ALPHA PAGE");
                    PDDocument bravo = scannedPage(0, 0, "BRAVO PAGE");
                    PDDocument document = new PDDocument()) {
                document.importPage(alpha.getPage(0));
                document.importPage(bravo.getPage(0));

                String[] pages =
                        service.ocrDocument(
                                        onePage,
                                        document,
                                        List.of("eng"),
                                        OcrOptions.DEFAULT,
                                        DPI,
                                        work)
                                .split("\f");

                assertTrue(pages[0].contains("ALPHA"), pages[0]);
                assertTrue(pages[1].contains("BRAVO"), pages[1]);
            }
        }

        @Test
        void rotatePagesTurnsSidewaysPagesUpright(@TempDir Path work) throws Exception {
            assumeTrue(Files.exists(Path.of(tessdata, "osd.traineddata")), "no osd.traineddata");
            Outcome out =
                    run(
                            scannedPage(0, 90, fullPage()),
                            new OcrOptions(false, false, true, false, false, false),
                            work);

            assertTrue(wordRecall(out.sidecar()) >= 0.9, out.sidecar());
            try (PDDocument doc = out.reload()) {
                // Content turned 90 degrees clockwise is corrected by turning it back.
                assertEquals(270, doc.getPage(0).getRotation());
            }
        }

        @Test
        void textLayerFollowsACroppedPage(@TempDir Path work) throws Exception {
            PDDocument document = scannedPage(0, 0, "STIRLING OCR WORKS");
            PDPage page = document.getPage(0);
            PDRectangle media = page.getMediaBox();
            page.setCropBox(
                    new PDRectangle(
                            media.getLowerLeftX() + 36,
                            media.getLowerLeftY() + 36,
                            media.getWidth() - 72,
                            media.getHeight() - 72));

            Outcome out = run(document, OcrOptions.DEFAULT, work);

            TextPosition first = firstPositionOf(out.reload(), "STIRLING");
            float pointsPerPixel = 72f / DPI;
            assertEquals(WORD_X * pointsPerPixel - 36, first.getX(), 8, "x of STIRLING");
            assertEquals(WORD_BASELINE * pointsPerPixel - 36, first.getY(), 8, "y of STIRLING");
        }

        @Test
        void chineseTextHasNoSpacesBetweenCharacters(@TempDir Path work) throws Exception {
            assumeTrue(
                    Files.exists(Path.of(tessdata, "chi_sim.traineddata")),
                    "TESSDATA_PREFIX has no chi_sim.traineddata");
            String[] lines = {"本季度的审查发现客户满意度上升", "供应商的交货时间仍然不稳定"};
            assumeTrue(
                    new Font(Font.SANS_SERIF, Font.BOLD, 44).canDisplayUpTo(String.join("", lines))
                            == -1,
                    "no font for Chinese");

            Outcome out =
                    run(scannedPage(0, 0, lines), OcrOptions.DEFAULT, work, List.of("chi_sim"));

            Pattern split = Pattern.compile("\\p{IsHan} +\\p{IsHan}");
            String layer = text(out.reload());
            assertTrue(layer.contains("审查"), layer);
            assertFalse(split.matcher(layer).find(), layer);
            assertFalse(split.matcher(out.sidecar()).find(), out.sidecar());
        }

        @Test
        void horizontalKoreanIsReadLineByLine(@TempDir Path work) throws Exception {
            assumeTrue(
                    Files.exists(Path.of(tessdata, "kor.traineddata")),
                    "TESSDATA_PREFIX has no kor.traineddata");
            String[] lines = {
                "이번 분기 검토 결과 고객 만족도는 크게 상승했습니다",
                "공급업체의 납기는 여전히 불안정하며 개선이 필요합니다",
                "시설팀은 다음 회의에서 비용 견적과 방안을 제시합니다",
                "송장은 발행일로부터 삼십 일 이내에 지급해야 합니다",
            };
            assumeTrue(
                    new Font(Font.SANS_SERIF, Font.BOLD, 44).canDisplayUpTo(String.join("", lines))
                            == -1,
                    "no font for Korean");

            Outcome out = run(scannedPage(0, 0, lines), OcrOptions.DEFAULT, work, List.of("kor"));

            int found = 0, total = 0;
            for (String line : lines) {
                for (String word : line.split(" ")) {
                    total++;
                    if (out.sidecar().contains(word)) found++;
                }
            }
            assertTrue(found >= total * 0.9, found + "/" + total + ": " + out.sidecar());
            String layer = text(out.reload());
            assertTrue(layer.contains("공급업체의"), layer);
        }

        /** Saves {@code source}, OCRs it the way the controller does and returns the result. */
        private Outcome run(PDDocument source, OcrOptions options, Path work) throws Exception {
            return run(source, options, work, List.of("eng"));
        }

        private Outcome run(
                PDDocument source, OcrOptions options, Path work, List<String> languages)
                throws Exception {
            Path in = work.resolve("in.pdf");
            try (source) {
                source.save(in.toFile());
            }
            try (PDDocument doc = Loader.loadPDF(in.toFile())) {
                String sidecar = service.ocrDocument(in, doc, languages, options, DPI, work);
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                doc.save(bytes);
                return new Outcome(sidecar, bytes.toByteArray());
            }
        }

        /** Leptonica needs a page's worth of lines to trust a skew angle, as OCRmyPDF's does. */
        private String[] fullPage() {
            String[] lines = new String[PARAGRAPH.length * 4];
            for (int i = 0; i < lines.length; i++) lines[i] = PARAGRAPH[i % PARAGRAPH.length];
            return lines;
        }

        private double wordRecall(String text) {
            int found = 0, total = 0;
            for (String line : PARAGRAPH) {
                for (String word : line.split(" ")) {
                    total++;
                    if (text.contains(word)) found++;
                }
            }
            return (double) found / total;
        }

        /**
         * A letter page as displayed, scanned at DPI, with /Rotate carrying the page turn and
         * {@code skew} turning the scanned content itself.
         */
        private PDDocument scannedPage(int rotation, double skew, String... lines)
                throws IOException {
            int width = Math.round(PAGE_WIDTH / 72 * DPI);
            int height = Math.round(PAGE_HEIGHT / 72 * DPI);
            BufferedImage scan = new BufferedImage(width, height, BufferedImage.TYPE_BYTE_GRAY);
            Graphics2D g = scan.createGraphics();
            g.setRenderingHint(
                    RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            g.setColor(Color.WHITE);
            g.fillRect(0, 0, width, height);
            g.rotate(Math.toRadians(skew), width / 2.0, height / 2.0);
            g.setColor(Color.BLACK);
            boolean single = lines.length == 1;
            g.setFont(new Font(Font.SANS_SERIF, Font.BOLD, single ? 110 : 44));
            for (int i = 0; i < lines.length; i++) {
                g.drawString(lines[i], single ? WORD_X : 200, WORD_BASELINE + i * 70);
            }
            g.dispose();

            boolean portrait = rotation % 180 == 0;
            // An offset media box catches a mapping that ignores the box origin.
            PDRectangle media =
                    new PDRectangle(
                            40,
                            25,
                            portrait ? PAGE_WIDTH : PAGE_HEIGHT,
                            portrait ? PAGE_HEIGHT : PAGE_WIDTH);
            PDDocument document = new PDDocument();
            PDPage page = new PDPage(media);
            page.setRotation(rotation);
            document.addPage(page);
            try (PDPageContentStream content = new PDPageContentStream(document, page)) {
                content.transform(OcrTextLayer.displayToUserSpace(media, rotation));
                content.drawImage(
                        LosslessFactory.createFromImage(document, scan),
                        0,
                        0,
                        PAGE_WIDTH,
                        PAGE_HEIGHT);
            }
            return document;
        }

        private PDDocument digitalPage() throws IOException {
            PDDocument document = new PDDocument();
            PDPage page = new PDPage(PDRectangle.LETTER);
            document.addPage(page);
            try (PDPageContentStream content = new PDPageContentStream(document, page)) {
                content.beginText();
                content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA_BOLD), 36);
                content.newLineAtOffset(72, 600);
                content.showText("SECRET DIGITAL TEXT");
                content.endText();
            }
            return document;
        }
    }

    private record Outcome(String sidecar, byte[] pdf) {
        PDDocument reload() throws IOException {
            return Loader.loadPDF(pdf);
        }
    }

    private static NativeTesseractService service(
            String tessdata, EndpointConfiguration endpoints) {
        return service(new ApplicationProperties(), tessdata, endpoints);
    }

    private static NativeTesseractService service(
            ApplicationProperties properties, String tessdata, EndpointConfiguration endpoints) {
        RuntimePathConfig paths = mock(RuntimePathConfig.class);
        when(paths.getTessDataPath()).thenReturn(tessdata);
        return new NativeTesseractService(properties, paths, endpoints);
    }

    private static int pixel(PIX pix, int x, int y) {
        int[] value = new int[1];
        pixGetPixel(pix, x, y, value);
        return value[0];
    }

    /** Images drawn by the page, including those inside forms such as the OCR text layer. */
    private static List<PDImageXObject> images(PDResources resources) throws IOException {
        List<PDImageXObject> found = new ArrayList<>();
        if (resources == null) return found;
        for (COSName name : resources.getXObjectNames()) {
            PDXObject xobject = resources.getXObject(name);
            if (xobject instanceof PDImageXObject image) found.add(image);
            else if (xobject instanceof PDFormXObject form)
                found.addAll(images(form.getResources()));
        }
        return found;
    }

    private static String text(PDDocument document) throws IOException {
        try (document) {
            return new PDFTextStripper().getText(document);
        }
    }

    private static TextPosition firstPositionOf(PDDocument document, String word)
            throws IOException {
        List<TextPosition> positions = new ArrayList<>();
        PDFTextStripper stripper =
                new PDFTextStripper() {
                    @Override
                    protected void writeString(String text, List<TextPosition> textPositions) {
                        positions.addAll(textPositions);
                    }
                };
        try (document) {
            stripper.getText(document);
        }
        StringBuilder chars = new StringBuilder();
        positions.forEach(position -> chars.append(position.getUnicode()));
        int index = chars.indexOf(word);
        assertTrue(index >= 0, "no " + word + " in " + chars);
        return positions.get(index);
    }

    private static double darkShare(BufferedImage image) {
        long dark = 0;
        for (int y = 0; y < image.getHeight(); y++) {
            for (int x = 0; x < image.getWidth(); x++) {
                if ((image.getRGB(x, y) & 0xff) < 128) dark++;
            }
        }
        return (double) dark / ((long) image.getWidth() * image.getHeight());
    }

    private static int occurrences(String text, String word) {
        int count = 0;
        for (int at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) count++;
        return count;
    }
}
