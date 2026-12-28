package stirling.software.SPDF.service.ocr;

import static org.bytedeco.leptonica.global.leptonica.kernelCreateFromString;
import static org.bytedeco.leptonica.global.leptonica.kernelDestroy;
import static org.bytedeco.leptonica.global.leptonica.pixConvertRGBToLuminance;
import static org.bytedeco.leptonica.global.leptonica.pixConvolve;
import static org.bytedeco.leptonica.global.leptonica.pixCopy;
import static org.bytedeco.leptonica.global.leptonica.pixDeskewGeneral;
import static org.bytedeco.leptonica.global.leptonica.pixDestroy;
import static org.bytedeco.leptonica.global.leptonica.pixGetDepth;
import static org.bytedeco.leptonica.global.leptonica.pixRotateOrth;
import static org.bytedeco.leptonica.global.leptonica.pixScale;
import static org.bytedeco.leptonica.global.leptonica.pixSetResolution;

import java.awt.image.BufferedImage;
import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Queue;
import java.util.Set;
import java.util.concurrent.CompletionService;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorCompletionService;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.ReentrantLock;

import javax.management.JMException;
import javax.management.ObjectName;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.multipdf.LayerUtility;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.graphics.form.PDFormXObject;
import org.apache.pdfbox.pdmodel.graphics.image.JPEGFactory;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.apache.pdfbox.text.PDFTextStripper;
import org.bytedeco.javacpp.BytePointer;
import org.bytedeco.javacpp.FloatPointer;
import org.bytedeco.javacpp.IntPointer;
import org.bytedeco.javacpp.PointerPointer;
import org.bytedeco.leptonica.L_KERNEL;
import org.bytedeco.leptonica.PIX;
import org.bytedeco.tesseract.PageIterator;
import org.bytedeco.tesseract.ResultIterator;
import org.bytedeco.tesseract.TessBaseAPI;
import org.bytedeco.tesseract.TessPDFRenderer;
import org.bytedeco.tesseract.global.tesseract;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;

import jakarta.annotation.PostConstruct;

import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.EndpointConfiguration;
import stirling.software.SPDF.utils.AutoRotateDetection.OsdResult;
import stirling.software.common.configuration.InstallationPathConfig;
import stirling.software.common.configuration.RuntimePathConfig;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.PdfPage;
import stirling.software.jpdfium.exception.JPDFiumException;
import stirling.software.jpdfium.exception.PdfCorruptException;
import stirling.software.jpdfium.exception.PdfPasswordException;

/**
 * Runs Tesseract in-process through JavaCPP, so OCR works where the tesseract CLI is not installed
 * (the desktop app bundles only a JRE). It mirrors OCRmyPDF's pipeline: pages are rendered with
 * pdfium (which, unlike a PDFBox document, can be shared by parallel workers), optionally turned
 * upright with Tesseract OSD, deskewed with Leptonica and cleaned the way OCRmyPDF's unpaper step
 * does ({@link OcrPageCleaner}), then OCRed in parallel, one Tesseract instance per worker thread.
 * Tesseract sees a lightly smoothed copy of each page: a 3x3 Gaussian removes scan speckle it
 * otherwise reads as glyphs (noisy test scans went from 94% to 100% word recall, with no loss on
 * clean, small or low-resolution text). PDFBox work happens on the calling thread afterwards,
 * because PDFBox documents are not thread-safe.
 *
 * <p>Availability is decided without loading anything: this platform's natives must be packaged,
 * the tessdata folder must hold a language, and the admin must not have removed the {@code
 * tesseract} or {@value #GROUP} group. The natives load on first use, or right after startup when
 * OCRmyPDF is absent, so instances where OCRmyPDF does the work never load them. Concurrent jobs
 * share the tesseract CLI's session limit.
 */
@Slf4j
@Service
public class NativeTesseractService {

    public static final String GROUP = "TesseractNative";

    /** OCRmyPDF's default --rotate-pages-threshold. */
    static final float OSD_MIN_CONFIDENCE = 14f;

    /** OCRmyPDF's default --tesseract-timeout; a page that runs over is left without OCR. */
    static final int PAGE_TIMEOUT_MS = 180_000;

    /** Larger pages render at a lower DPI: an A0 sheet at 300 dpi is ~140 Mpx, 560 MB as RGBA. */
    static final long MAX_PAGE_PIXELS = 50_000_000L;

    /** Native cost per Tesseract worker: ~96 MB measured, headroom for multi-language models. */
    static final long TESSERACT_WORKER_BYTES = 150L << 20;

    /** Below this Leptonica's estimate is noise; straightening would only blur the page. */
    private static final float MIN_DESKEW_DEGREES = 0.1f;

    /**
     * Without deskew, a page skewed by this much is straightened for Tesseract only. Its layout
     * analysis lost whole paragraphs from 3 degrees up and read nothing at 4-6 (as OCRmyPDF's
     * Tesseract did on the same pages), while pages within a degree read as well either way.
     */
    private static final float MIN_READ_SKEW_DEGREES = 1f;

    /**
     * How far either way Leptonica looks for skew. Its default of 7 gives no confidence in an angle
     * within a degree of the edge, so a page scanned 6 degrees off was left as it was.
     */
    private static final float SKEW_SEARCH_DEGREES = 10f;

    /** ApplicationProperties' own default for system.maxDPI. */
    private static final int DEFAULT_MAX_DPI = 500;

    private static final String JAVACPP_CACHE_DIR = "org.bytedeco.javacpp.cachedir";

    private static final boolean WINDOWS =
            System.getProperty("os.name", "").toLowerCase(Locale.ROOT).startsWith("windows");

    private final ApplicationProperties applicationProperties;
    private final RuntimePathConfig runtimePathConfig;
    private final EndpointConfiguration endpointConfiguration;
    private final Semaphore sessions;
    private final Object loadLock = new Object();
    private volatile boolean available;
    // null until the first load attempt, then whether it succeeded
    private volatile Boolean loaded;

    public NativeTesseractService(
            ApplicationProperties applicationProperties,
            RuntimePathConfig runtimePathConfig,
            EndpointConfiguration endpointConfiguration) {
        this.applicationProperties = applicationProperties;
        this.runtimePathConfig = runtimePathConfig;
        this.endpointConfiguration = endpointConfiguration;
        this.sessions =
                new Semaphore(
                        applicationProperties
                                .getProcessExecutor()
                                .getSessionLimit()
                                .getTesseractSessionLimit(),
                        true);
    }

    @PostConstruct
    void probe() {
        available = computeAvailability();
        if (!available) disableGroup();
    }

    /** Desktop users OCR locally from the start, so the first job should not pay for loading. */
    @EventListener(ApplicationReadyEvent.class)
    void warmUp() {
        if (available && !endpointConfiguration.isGroupEnabled("OCRmyPDF")) {
            Thread.ofVirtual().name("tesseract-native-load").start(this::loadOnce);
        }
    }

    /** True when OCR can run here; never blocks on loading the natives. */
    public boolean isAvailable() {
        return available;
    }

    /** Re-reads the tessdata folder, e.g. after a language was installed. */
    public synchronized void refreshAvailability() {
        boolean now = computeAvailability();
        if (now && !available) endpointConfiguration.enableGroup(GROUP);
        if (!now && available) disableGroup();
        available = now;
    }

    // With no language installed the engine still counts as available where one can be added,
    // because adding one goes through the OCR tool's own language picker.
    private boolean computeAvailability() {
        if (Boolean.FALSE.equals(loaded) || removedByConfig() || !nativesPackaged()) return false;
        String tessData = runtimePathConfig.getTessDataPath();
        if (OcrLanguages.installed(tessData).isEmpty() && !OcrLanguages.canInstall(tessData)) {
            log.info("In-process Tesseract disabled: no languages in {}", tessData);
            return false;
        }
        return true;
    }

    private void disableGroup() {
        endpointConfiguration.disableGroup(GROUP, EndpointConfiguration.DisableReason.DEPENDENCY);
    }

    /** Removing the tesseract group is how admins have always switched Tesseract OCR off. */
    private boolean removedByConfig() {
        ApplicationProperties.Endpoints endpoints = applicationProperties.getEndpoints();
        List<String> removed = endpoints == null ? null : endpoints.getGroupsToRemove();
        return removed != null
                && removed.stream()
                        .anyMatch(
                                g -> "tesseract".equalsIgnoreCase(g) || GROUP.equalsIgnoreCase(g));
    }

    /** Looks for this platform's JNI library on the classpath without loading it. */
    static boolean nativesPackaged() {
        String platform = javacppPlatform();
        if (platform == null) return false;
        String library =
                "org/bytedeco/tesseract/" + platform + "/" + System.mapLibraryName("jnitesseract");
        return NativeTesseractService.class.getClassLoader().getResource(library) != null;
    }

    /** JavaCPP's platform name, matching the classifiers chosen in app/common/build.gradle. */
    static String javacppPlatform() {
        String os = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
        String arch = System.getProperty("os.arch", "").toLowerCase(Locale.ROOT);
        String cpu =
                switch (arch) {
                    case "amd64", "x86_64" -> "x86_64";
                    case "aarch64", "arm64" -> "arm64";
                    default -> null;
                };
        if (cpu == null) return null;
        if (os.startsWith("windows")) return "windows-" + cpu;
        if (os.startsWith("mac")) return "macosx-" + cpu;
        if (os.startsWith("linux")) return "linux-" + cpu;
        return null;
    }

    private boolean loadOnce() {
        Boolean state = loaded;
        if (state != null) return state;
        synchronized (loadLock) {
            if (loaded == null) {
                loaded = loadNatives();
                if (!loaded) refreshAvailability();
            }
            return loaded;
        }
    }

    private void ensureLoaded() throws IOException {
        if (!loadOnce()) throw new IOException("The OCR engine could not start on this system");
    }

    /** Whether Tesseract can initialise {@code language} from {@code tessdataDir}. */
    public boolean canLoadLanguage(Path tessdataDir, String language) throws IOException {
        ensureLoaded();
        try (TessBaseAPI api = new TessBaseAPI()) {
            boolean ok = api.Init(nativePath(tessdataDir), language, tesseract.OEM_LSTM_ONLY) == 0;
            api.End();
            return ok;
        }
    }

    /**
     * Tesseract's orientation verdict on one rendered page, or empty when it has none. The tessdata
     * folder must hold osd.traineddata.
     */
    public Optional<OsdResult> detectOrientation(BufferedImage page, int dpi)
            throws IOException, InterruptedException {
        ensureLoaded();
        sessions.acquire();
        PIX pix = null;
        TessBaseAPI osd = null;
        try {
            osd = openOsd(nativePath(Path.of(runtimePathConfig.getTessDataPath())));
            if (osd == null) throw new IOException("Tesseract could not load osd.traineddata");
            pix = OcrPageImages.fromImage(page);
            if (pix == null) throw new IOException("Could not allocate the page image");
            pixSetResolution(pix, dpi, dpi);
            return orientation(osd, pix);
        } finally {
            if (osd != null) {
                osd.End();
                osd.close();
            }
            if (pix != null) pixDestroy(pix);
            sessions.release();
        }
    }

    /** Tesseract with only its orientation model, or null when that cannot be loaded. */
    private static TessBaseAPI openOsd(String tessData) {
        TessBaseAPI osd = new TessBaseAPI();
        if (osd.Init(tessData, "osd") != 0) {
            osd.close();
            return null;
        }
        osd.SetPageSegMode(tesseract.PSM_OSD_ONLY);
        return osd;
    }

    private static Optional<OsdResult> orientation(TessBaseAPI osd, PIX pix) {
        osd.SetImage(pix);
        try (IntPointer degrees = new IntPointer(1);
                FloatPointer confidence = new FloatPointer(1);
                FloatPointer scriptConfidence = new FloatPointer(1);
                PointerPointer<BytePointer> script = new PointerPointer<>(1)) {
            if (!osd.DetectOrientationScript(degrees, confidence, script, scriptConfidence)) {
                return Optional.empty();
            }
            // OSD reports the image's clockwise rotation; the correction turns it back.
            return Optional.of(
                    new OsdResult(Math.floorMod(360 - degrees.get(), 360), confidence.get()));
        }
    }

    /**
     * OCRs {@code document}, which must be loaded from {@code pdfFile}, in place and returns the
     * sidecar text, pages separated by form feeds. Pages that already have text are skipped unless
     * {@code options.force()}; a page Tesseract cannot finish within {@link #PAGE_TIMEOUT_MS} is
     * left as it was, as OCRmyPDF does.
     */
    public String ocrDocument(
            Path pdfFile,
            PDDocument document,
            List<String> languages,
            OcrOptions options,
            int dpi,
            Path workDir)
            throws IOException, InterruptedException {
        int pageCount = document.getNumberOfPages();
        String[] sidecar = new String[pageCount];
        List<Integer> ocrPages = new ArrayList<>();
        PDFTextStripper stripper = new PDFTextStripper();
        for (int i = 0; i < pageCount; i++) {
            if (!options.force() && pageHasText(stripper, document, i)) {
                sidecar[i] = skipped(i);
            } else {
                ocrPages.add(i);
            }
        }

        if (!ocrPages.isEmpty()) {
            ensureLoaded();
            recognise(
                    pdfFile,
                    document,
                    ocrPages,
                    languages,
                    options,
                    dpi,
                    workDir,
                    result -> {
                        if (result.textLayer() == null) {
                            sidecar[result.index()] = skipped(result.index());
                            return;
                        }
                        apply(document, result);
                        sidecar[result.index()] = result.text();
                    });
        }
        if (options.removeImages()) OcrOutputOptimizer.removeImages(document);
        long saved = OcrOutputOptimizer.deflateJpegs(document);
        if (saved > 0) log.debug("Re-wrapping JPEGs in Flate saved {} bytes", saved);
        return String.join("\f", sidecar);
    }

    private static String skipped(int index) {
        return "[OCR skipped on page " + (index + 1) + "]";
    }

    /**
     * One OCRed page, ready for the PDFBox thread; a null text layer means it was left as is.
     * {@code readTurn} is the clockwise degrees the copy Tesseract read was turned to straighten
     * it, which the text layer is turned back by.
     */
    private record PageResult(
            int index,
            Path textLayer,
            String text,
            OcrPageImages.Encoded replacement,
            int rotate,
            float readTurn) {}

    /** Receives each finished page on the calling thread, where PDFBox work has to happen. */
    @FunctionalInterface
    private interface PageSink {
        void accept(PageResult result) throws IOException;
    }

    /**
     * OCRs {@code pages} and hands each to {@code sink} as soon as it is done, in whatever order
     * they finish. A replacement image then moves into the document, whose streams spill to disk,
     * instead of every page's image waiting in the heap for the last page.
     */
    private void recognise(
            Path pdfFile,
            PDDocument document,
            List<Integer> pages,
            List<String> languages,
            OcrOptions options,
            int dpi,
            Path workDir,
            PageSink sink)
            throws IOException, InterruptedException {
        String tessData = runtimePathConfig.getTessDataPath();
        boolean osd = options.rotatePages() && Files.exists(Path.of(tessData, "osd.traineddata"));
        if (options.rotatePages() && !osd) {
            log.warn("Rotate pages requested but osd.traineddata is missing from {}", tessData);
        }
        // Force, deskew and clean-final replace the page with what was OCRed: colour must survive.
        boolean keepColour = options.replacesPages();
        Map<Integer, PagePlan> plans = new HashMap<>();
        long largest = 1;
        for (int index : pages) {
            PDPage page = document.getPage(index);
            PagePlan plan = plan(page, dpi, maxDpi(), keepColour, options.clean());
            plans.put(index, plan);
            largest = Math.max(largest, pixels(page, plan.renderDpi()));
        }
        int workers = workerCount(pages.size(), largest, keepColour, sessionLimit());
        String language = String.join("+", languages);
        String nativeTessData = nativePath(Path.of(tessData));
        long timeoutMinutes =
                applicationProperties
                        .getProcessExecutor()
                        .getTimeoutMinutes()
                        .getTesseractTimeoutMinutes();

        sessions.acquire();
        // Time spent queued behind other jobs does not count against this one.
        long deadline = System.nanoTime() + TimeUnit.MINUTES.toNanos(timeoutMinutes);
        Queue<Worker> started = new ConcurrentLinkedQueue<>();
        ThreadLocal<Worker> local = new ThreadLocal<>();
        AtomicBoolean failed = new AtomicBoolean();
        ThreadPoolExecutor pool = workerPool(workers, deadline);
        PdfDocument pdf = openWithPdfium(pdfFile);
        try {
            Renderer renderer = renderer(pdf, document);
            CompletionService<PageResult> finished = new ExecutorCompletionService<>(pool);
            // Only pages not yet taken: a finished future holds its result, image included.
            Set<Future<PageResult>> pending = new HashSet<>();
            // Pages render here, one at a time as pdfium allows, and each goes to an idle worker.
            // A worker starts only when none is idle, so the pool grows to what rendering feeds.
            // Between renders, pages that are done go to the sink.
            for (int index : pages) {
                if (failed.get()) break;
                if (System.nanoTime() > deadline) throw timedOut(timeoutMinutes, null);
                PagePlan plan = plans.get(index);
                PIX pix = renderer.render(index, plan.renderDpi(), keepColour && !plan.bilevel());
                try {
                    pending.add(
                            finished.submit(
                                    () -> {
                                        try {
                                            Worker worker = local.get();
                                            if (worker == null) {
                                                try {
                                                    worker =
                                                            new Worker(
                                                                    nativeTessData, language, osd);
                                                } catch (IOException | RuntimeException e) {
                                                    // process() frees the page; it won't run.
                                                    pixDestroy(pix);
                                                    throw e;
                                                }
                                                started.add(worker);
                                                local.set(worker);
                                            }
                                            return worker.process(
                                                    index, pix, plan, options, workDir);
                                        } catch (IOException | RuntimeException e) {
                                            failed.set(true);
                                            throw e;
                                        }
                                    }));
                } catch (RejectedExecutionException e) {
                    pixDestroy(pix);
                    throw timedOut(timeoutMinutes, e);
                }
                for (Future<PageResult> done; (done = finished.poll()) != null; ) {
                    sink.accept(take(done, pending));
                }
            }
            while (!pending.isEmpty()) {
                long remaining = Math.max(0, deadline - System.nanoTime());
                Future<PageResult> done = finished.poll(remaining, TimeUnit.NANOSECONDS);
                if (done == null) {
                    pending.forEach(f -> f.cancel(true));
                    throw timedOut(timeoutMinutes, null);
                }
                sink.accept(take(done, pending));
            }
        } finally {
            try {
                pool.shutdownNow();
                // A native call ignores interrupts but is bounded by PAGE_TIMEOUT_MS. Closing a
                // Tesseract instance a worker is still using would crash the JVM, so if one is
                // still running its instances are left allocated instead.
                if (pool.awaitTermination(PAGE_TIMEOUT_MS + 60_000L, TimeUnit.MILLISECONDS)) {
                    started.forEach(Worker::close);
                    if (pdf != null) pdf.close();
                } else {
                    log.error("OCR workers outlived the page timeout; their memory is not freed");
                }
            } finally {
                sessions.release();
            }
        }
    }

    /** A finished page's result; a failed page cancels the rest and rethrows its cause. */
    private static PageResult take(Future<PageResult> done, Set<Future<PageResult>> pending)
            throws IOException, InterruptedException {
        pending.remove(done);
        try {
            return done.get();
        } catch (ExecutionException e) {
            pending.forEach(f -> f.cancel(true));
            Throwable cause = e.getCause();
            if (cause instanceof IOException io) throw io;
            if (cause instanceof RuntimeException re) throw re;
            throw new IOException("OCR failed", cause);
        }
    }

    private static IOException timedOut(long minutes, Exception cause) {
        return new IOException("OCR did not finish within " + minutes + " minutes", cause);
    }

    /**
     * Up to {@code max} workers, each started only when a page is ready and no worker is idle. When
     * all are busy the renderer waits for one, so at most one rendered page waits beyond them.
     */
    static ThreadPoolExecutor workerPool(int max, long deadline) {
        AtomicInteger threadIds = new AtomicInteger();
        return new ThreadPoolExecutor(
                0,
                max,
                1,
                TimeUnit.HOURS,
                new SynchronousQueue<>(),
                r -> {
                    Thread t = new Thread(r, "ocr-worker-" + threadIds.incrementAndGet());
                    t.setDaemon(true);
                    return t;
                },
                (task, executor) -> {
                    try {
                        long wait = deadline - System.nanoTime();
                        if (executor.isShutdown()
                                || !executor.getQueue().offer(task, wait, TimeUnit.NANOSECONDS)) {
                            throw new RejectedExecutionException("No OCR worker became free");
                        }
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        throw new RejectedExecutionException(e);
                    }
                });
    }

    /** Renders one page straight into a Leptonica image. Callers must hold no other locks. */
    @FunctionalInterface
    private interface Renderer {
        PIX render(int index, int dpi, boolean colour) throws IOException;
    }

    /** pdfium's handle on the file, or null when pdfium cannot open a file PDFBox repaired. */
    private static PdfDocument openWithPdfium(Path pdfFile) {
        try {
            return PdfDocument.open(pdfFile);
        } catch (PdfCorruptException | PdfPasswordException e) {
            log.warn("pdfium cannot open the file ({}); rendering with PDFBox", e.getMessage());
            return null;
        }
    }

    /**
     * pdfium renders from the file while pages are counted and changed on the PDFBox document; if
     * pdfium cannot open the file or the two parsers disagree about the page tree (a damaged file
     * one of them repaired), PDFBox renders instead so every text layer lands on the page it came
     * from, and so it does for a page pdfium cannot load. Either way one page is rendered at a time
     * and converted before the lock is released, so a single RGBA buffer is alive at once.
     */
    private Renderer renderer(PdfDocument pdf, PDDocument document) {
        ReentrantLock lock = new ReentrantLock();
        PDFRenderer pdfBox = new PDFRenderer(document);
        if (pdf == null || pdf.pageCount() != document.getNumberOfPages()) {
            if (pdf != null) {
                log.warn(
                        "pdfium sees {} pages but PDFBox sees {}; rendering with PDFBox",
                        pdf.pageCount(),
                        document.getNumberOfPages());
            }
            return (index, dpi, colour) ->
                    locked(lock, index, dpi, () -> renderWithPdfBox(pdfBox, index, dpi, colour));
        }
        return (index, dpi, colour) ->
                toDepth(
                        locked(
                                lock,
                                index,
                                dpi,
                                () -> {
                                    try (PdfPage page = pdf.page(index)) {
                                        return OcrPageImages.render(page, dpi);
                                    } catch (JPDFiumException e) {
                                        log.warn(
                                                "pdfium cannot render page {} ({}); rendering it with PDFBox",
                                                index + 1,
                                                e.getMessage());
                                        return renderWithPdfBox(pdfBox, index, dpi, colour);
                                    }
                                }),
                        colour);
    }

    /** Converts to grey outside the render lock, so pdfium is held only while it draws. */
    private static PIX toDepth(PIX pix, boolean colour) {
        if (colour || pixGetDepth(pix) != 32) return pix;
        PIX gray = pixConvertRGBToLuminance(pix);
        pixDestroy(pix);
        if (gray == null) throw new IllegalStateException("Could not convert the page to grey");
        return gray;
    }

    private static PIX renderWithPdfBox(PDFRenderer pdfBox, int index, int dpi, boolean colour)
            throws IOException {
        return OcrPageImages.fromImage(
                pdfBox.renderImageWithDPI(index, dpi, colour ? ImageType.RGB : ImageType.GRAY));
    }

    private static PIX locked(
            ReentrantLock lock, int index, int dpi, ExceptionUtils.RenderOperation<PIX> render)
            throws IOException {
        lock.lock();
        try {
            PIX pix = ExceptionUtils.handleOomRendering(index + 1, dpi, render);
            if (pix == null) throw new IOException("Could not allocate page " + (index + 1));
            return pix;
        } finally {
            lock.unlock();
        }
    }

    /**
     * Resolution and form for one page: Tesseract reads it at {@code renderDpi}; a replacement
     * image is written at {@code outputDpi}, which is never higher, and 1-bit when {@code bilevel}.
     * {@code sourceDpi} is the scan's own resolution, or {@code renderDpi} when the page is not a
     * scan or was not measured.
     */
    record PagePlan(int renderDpi, int outputDpi, int sourceDpi, boolean bilevel) {}

    /**
     * Tesseract reads every page at {@code dpi} or more. A page that may be replaced keeps its
     * scan's own resolution, rendered at that DPI when it is higher (up to {@code maxDpi}) and
     * written back at it when it is lower, and a black-and-white scan stays black-and-white. A page
     * being cleaned is measured too, because cleaning works in the scan's own pixels. Other pages
     * render and write at {@code dpi}.
     */
    static PagePlan plan(PDPage page, int dpi, int maxDpi, boolean replacing, boolean cleaning)
            throws IOException {
        Optional<OcrPageScan.Scan> scan =
                replacing || cleaning ? OcrPageScan.scan(page) : Optional.empty();
        if (scan.isEmpty()) {
            int render = pageDpi(page, dpi);
            return new PagePlan(render, render, render, false);
        }
        int source = scan.get().dpi();
        int render = pageDpi(page, replacing ? Math.max(dpi, Math.min(source, maxDpi)) : dpi);
        int output = replacing ? Math.min(source, render) : render;
        return new PagePlan(render, output, source, scan.get().bilevel());
    }

    private int maxDpi() {
        ApplicationProperties.System system = applicationProperties.getSystem();
        return system != null ? system.getMaxDPI() : DEFAULT_MAX_DPI;
    }

    /** The requested DPI, lowered just enough to keep the page under {@link #MAX_PAGE_PIXELS}. */
    static int pageDpi(PDPage page, int dpi) {
        double pixels = pixels(page, dpi);
        if (pixels <= MAX_PAGE_PIXELS) return dpi;
        return Math.max(1, (int) Math.floor(dpi * Math.sqrt(MAX_PAGE_PIXELS / pixels)));
    }

    private static long pixels(PDPage page, int dpi) {
        PDRectangle box = page.getCropBox();
        return (long) (box.getWidth() / 72 * dpi) * (long) (box.getHeight() / 72 * dpi);
    }

    /**
     * One worker per core, as OCRmyPDF's --jobs defaults to, but no more pages in flight than fit
     * in half the memory outside the heap, where Leptonica and Tesseract allocate, or in half the
     * heap, where replacement pages are encoded. Total memory is the container's limit when there
     * is one.
     */
    static int workerCount(int pages, long pagePixels, boolean colour, int sessions) {
        long heap = Runtime.getRuntime().maxMemory();
        return workerCount(
                pages,
                pagePixels,
                colour,
                heap,
                totalMemory(heap),
                Runtime.getRuntime().availableProcessors(),
                sessions);
    }

    static int workerCount(
            int pages,
            long pagePixels,
            boolean colour,
            long heap,
            long total,
            int cores,
            int sessions) {
        long pageBytes = Math.max(1, pagePixels * (colour ? 12L : 8L));
        // Concurrent jobs each size their own pool, so each gets its share of the budget.
        long share = Math.max(1, sessions) * 2L;
        long byNative = Math.max(0, total - heap) / share / (pageBytes + TESSERACT_WORKER_BYTES);
        long byHeap = heap / share / pageBytes;
        long limit = Math.min(Math.min(cores, pages), byNative);
        return (int) Math.max(1, Math.min(limit, byHeap));
    }

    private int sessionLimit() {
        return applicationProperties
                .getProcessExecutor()
                .getSessionLimit()
                .getTesseractSessionLimit();
    }

    /** Twice the heap when the runtime cannot say, which leaves the heap as the only limit. */
    private static long totalMemory(long heap) {
        try {
            Object size =
                    ManagementFactory.getPlatformMBeanServer()
                            .getAttribute(
                                    new ObjectName(ManagementFactory.OPERATING_SYSTEM_MXBEAN_NAME),
                                    "TotalMemorySize");
            if (size instanceof Long bytes && bytes > 0) return bytes;
        } catch (JMException | RuntimeException e) {
            // The attribute comes from jdk.management, which the desktop's runtime leaves out.
        }
        return 2 * heap;
    }

    /**
     * How to name {@code path} to Tesseract and Leptonica, which open files with fopen. On Windows
     * that reads the bytes in the ANSI code page, so a folder under a non-ASCII user name cannot be
     * opened by its absolute path; relative to the working directory, which on desktop is in the
     * same profile, it can.
     */
    static String nativePath(Path path) {
        return nativePath(path, Path.of("").toAbsolutePath(), WINDOWS);
    }

    static String nativePath(Path path, Path workingDir, boolean windows) {
        Path absolute = path.toAbsolutePath().normalize();
        if (!windows || isAscii(absolute.toString())) return absolute.toString();
        try {
            String relative =
                    workingDir.toAbsolutePath().normalize().relativize(absolute).toString();
            if (isAscii(relative)) return relative.isEmpty() ? "." : relative;
        } catch (IllegalArgumentException e) {
            // A path on another drive has no relative form.
        }
        log.warn("Tesseract cannot open {} on Windows: the path is not ASCII", absolute);
        return absolute.toString();
    }

    private static boolean isAscii(String text) {
        return text.chars().allMatch(c -> c < 128);
    }

    private void apply(PDDocument document, PageResult result) throws IOException {
        PDPage page = document.getPage(result.index());
        if (result.rotate() != 0) {
            page.setRotation(Math.floorMod(page.getRotation() + result.rotate(), 360));
        }
        if (result.replacement() != null) {
            OcrPageImages.Encoded encoded = result.replacement();
            PDImageXObject image =
                    encoded.jpeg() != null
                            ? JPEGFactory.createFromByteArray(document, encoded.jpeg())
                            : encoded.bilevel().toImage(document);
            OcrTextLayer.replaceWithImage(document, page, image);
        }
        try (PDDocument textLayer = Loader.loadPDF(result.textLayer().toFile())) {
            CjkSpacing.joinTextLayer(textLayer, result.text());
            SkewedWords.level(textLayer, result.readTurn());
            PDFormXObject form = new LayerUtility(document).importPageAsForm(textLayer, 0);
            OcrTextLayer.graft(document, page, form);
        }
    }

    private static boolean pageHasText(PDFTextStripper stripper, PDDocument document, int pageIndex)
            throws IOException {
        stripper.setStartPage(pageIndex + 1);
        stripper.setEndPage(pageIndex + 1);
        return !stripper.getText(document).isBlank();
    }

    /** Thread-confined Tesseract instances: TessBaseAPI keeps per-page state between calls. */
    private static final class Worker implements AutoCloseable {

        private final String tessData;
        private final TessBaseAPI ocr = new TessBaseAPI();
        private final boolean korean;
        private TessBaseAPI osd;
        private L_KERNEL smoothing;

        Worker(String tessData, String language, boolean withOsd) throws IOException {
            this.tessData = tessData;
            this.korean = List.of(language.split("\\+")).contains("kor");
            // Models that also carry the legacy engine would otherwise run both engines.
            if (ocr.Init(tessData, language, tesseract.OEM_LSTM_ONLY) != 0) {
                ocr.close();
                throw new IOException("Tesseract could not load languages " + language);
            }
            // The API defaults to one uniform block; the CLI (and so OCRmyPDF) analyses layout.
            ocr.SetPageSegMode(tesseract.PSM_AUTO);
            smoothing = kernelCreateFromString(3, 3, 1, 1, "1 2 1 2 4 2 1 2 1");
            if (withOsd) {
                osd = openOsd(tessData);
                if (osd == null) {
                    log.warn("Tesseract could not load osd.traineddata; pages are not rotated");
                }
            }
        }

        /** Takes ownership of {@code pix}, rendered at {@code plan.renderDpi()}. */
        PageResult process(int index, PIX pix, PagePlan plan, OcrOptions options, Path workDir)
                throws IOException {
            int dpi = plan.renderDpi();
            try {
                pixSetResolution(pix, dpi, dpi);
                int rotate = osd != null ? orientationCorrection(pix) : 0;
                if (rotate != 0) pix = replace(pix, pixRotateOrth(pix, rotate / 90));
                boolean straightened = false;
                if (options.deskew()) {
                    Straightened deskewed = straightened(pix, MIN_DESKEW_DEGREES, index);
                    if (deskewed != null) {
                        pix = replace(pix, deskewed.pix());
                        straightened = true;
                    }
                }
                pixSetResolution(pix, dpi, dpi);
                Path base = workDir.resolve("page-" + index);
                // clean-final cleans the page itself; clean only the copy Tesseract reads.
                PIX cleaned = null;
                if (options.cleanFinal()) {
                    OcrPageCleaner.clean(pix, dpi, plan.sourceDpi());
                } else if (options.clean()) {
                    cleaned = pixCopy(null, pix);
                    if (cleaned != null) OcrPageCleaner.clean(cleaned, dpi, plan.sourceDpi());
                }
                PIX page = cleaned != null ? cleaned : pix;
                Straightened level =
                        options.deskew() ? null : straightened(page, MIN_READ_SKEW_DEGREES, index);
                PIX read = level != null ? level.pix() : page;
                if (level != null) pixSetResolution(read, dpi, dpi);
                PIX input = smoothed(read, dpi);
                Reading reading;
                try {
                    reading = read(input, base);
                    // Smoothing can leave layout analysis finding no text at all on a skewed page.
                    if (reading != null && reading.text().isBlank() && input != read) {
                        Reading sharp = read(read, Path.of(base + "-sharp"));
                        if (sharp != null) reading = sharp;
                    }
                } finally {
                    if (input != read) pixDestroy(input);
                    if (level != null) pixDestroy(level.pix());
                    if (cleaned != null) pixDestroy(cleaned);
                }
                if (reading == null) {
                    log.warn(
                            "Page {} not OCRed: Tesseract failed or ran past {} s",
                            index + 1,
                            PAGE_TIMEOUT_MS / 1000);
                    return new PageResult(index, null, null, null, 0, 0);
                }
                OcrPageImages.Encoded replacement =
                        options.force() || straightened || options.cleanFinal()
                                ? replacement(pix, plan)
                                : null;
                return new PageResult(
                        index,
                        reading.textLayer(),
                        reading.text(),
                        replacement,
                        rotate,
                        level != null ? level.degrees() : 0);
            } finally {
                pixDestroy(pix);
            }
        }

        /** A straightened copy of a page and the clockwise degrees Leptonica turned it. */
        private record Straightened(PIX pix, float degrees) {}

        /**
         * A straightened copy of {@code pix}, or null when Leptonica is unsure of the skew or finds
         * less than {@code minDegrees}.
         */
        private static Straightened straightened(PIX pix, float minDegrees, int index) {
            FloatPointer angle = new FloatPointer(1);
            FloatPointer confidence = new FloatPointer(1);
            PIX deskewed =
                    pixDeskewGeneral(pix, 0, SKEW_SEARCH_DEGREES, 0, 2, 0, angle, confidence);
            log.debug(
                    "Page {} skew {} degrees (confidence {})",
                    index + 1,
                    angle.get(),
                    confidence.get());
            if (deskewed == null) return null;
            // An unsure Leptonica returns a clone, and JavaCPP hands back the same Java object for
            // the same address, so the clone's reference is released through a separate handle to
            // keep pix itself valid.
            if (deskewed.address() == pix.address()) {
                pixDestroy(new PIX(deskewed));
                return null;
            }
            if (Math.abs(angle.get()) < minDegrees) {
                pixDestroy(deskewed);
                return null;
            }
            return new Straightened(deskewed, angle.get());
        }

        /** The page as OCRed, encoded at the plan's output DPI and form. */
        private static OcrPageImages.Encoded replacement(PIX pix, PagePlan plan)
                throws IOException {
            float scale = (float) plan.outputDpi() / plan.renderDpi();
            PIX scaled = scale < 1 ? pixScale(pix, scale, scale) : null;
            PIX source = scaled != null ? scaled : pix;
            try {
                return plan.bilevel()
                        ? OcrPageImages.bilevel(source)
                        : OcrPageImages.encode(OcrPageImages.toImage(source));
            } finally {
                if (scaled != null) pixDestroy(scaled);
            }
        }

        /** Clockwise degrees that make the page upright, or 0 when OSD is unsure. */
        private int orientationCorrection(PIX pix) {
            return orientation(osd, pix)
                    .filter(verdict -> verdict.confidence() >= OSD_MIN_CONFIDENCE)
                    .map(OsdResult::rotate)
                    .orElse(0);
        }

        /**
         * One reading of a page: its plain text, its text-only PDF page, Tesseract's mean
         * confidence and whether layout analysis found vertical text blocks.
         */
        private record Reading(String text, Path textLayer, int confidence, boolean verticalText) {}

        /**
         * Reads the page with layout analysis. When Korean is loaded and that reports vertical text
         * blocks, the page is read again as one column and the reading Tesseract is surer of wins:
         * its column finder takes the even grid of Hangul syllables for vertical text, which left
         * horizontal Korean at 73-84% character errors, against 0-2% as one column. Truly vertical
         * pages are handled as a vertical page rather than as such blocks, so they are not read
         * twice. Other languages keep layout analysis, which a page with a rotated margin note
         * still needs to read its columns in order.
         *
         * @return null when Tesseract failed or hit the page timeout
         */
        private Reading read(PIX pix, Path base) {
            Reading auto = recognise(pix, base);
            if (auto == null || !korean || !auto.verticalText()) return auto;
            ocr.SetPageSegMode(tesseract.PSM_SINGLE_COLUMN);
            try {
                Reading column = recognise(pix, Path.of(base + "-column"));
                return column != null && column.confidence() > auto.confidence() ? column : auto;
            } finally {
                ocr.SetPageSegMode(tesseract.PSM_AUTO);
            }
        }

        private Reading recognise(PIX pix, Path base) {
            try (TessPDFRenderer renderer = new TessPDFRenderer(nativePath(base), tessData, true)) {
                if (!renderer.BeginDocument("OCR")
                        || !ocr.ProcessPage(pix, 0, "page", null, PAGE_TIMEOUT_MS, renderer)
                        || !renderer.EndDocument()) {
                    return null;
                }
            }
            BytePointer text = ocr.GetUTF8Text();
            try {
                String plain =
                        text == null ? "" : CjkSpacing.join(text.getString(StandardCharsets.UTF_8));
                return new Reading(
                        plain, Path.of(base + ".pdf"), ocr.MeanTextConf(), hasVerticalBlocks());
            } finally {
                if (text != null) tesseract.TessDeleteText(text);
            }
        }

        private boolean hasVerticalBlocks() {
            ResultIterator results = tesseract.TessBaseAPIGetIterator(ocr);
            if (results == null) return false;
            try {
                PageIterator blocks = tesseract.TessResultIteratorGetPageIterator(results);
                do {
                    if (tesseract.TessPageIteratorBlockType(blocks) == tesseract.PT_VERTICAL_TEXT) {
                        return true;
                    }
                } while (tesseract.TessPageIteratorNext(blocks, tesseract.RIL_BLOCK));
                return false;
            } finally {
                tesseract.TessResultIteratorDelete(results);
            }
        }

        /** Greyscale, Gaussian-smoothed copy for Tesseract; falls back to {@code pix} itself. */
        private PIX smoothed(PIX pix, int dpi) {
            PIX gray = pixGetDepth(pix) == 32 ? pixConvertRGBToLuminance(pix) : null;
            PIX smooth = pixConvolve(gray != null ? gray : pix, smoothing, 8, 1);
            if (gray != null) pixDestroy(gray);
            if (smooth == null) return pix;
            pixSetResolution(smooth, dpi, dpi);
            return smooth;
        }

        private static PIX replace(PIX old, PIX replacement) {
            if (replacement == null) return old;
            pixDestroy(old);
            return replacement;
        }

        @Override
        public void close() {
            ocr.End();
            ocr.close();
            if (smoothing != null) kernelDestroy(smoothing);
            if (osd != null) {
                osd.End();
                osd.close();
            }
        }
    }

    /**
     * JavaCPP unpacks the natives into ~/.javacpp/cache unless told otherwise. The desktop app
     * keeps them with its own data, and a home folder that cannot be written falls back to temp.
     */
    private static void chooseNativeCache() {
        if (System.getProperty(JAVACPP_CACHE_DIR) != null) return;
        Path dir;
        if (OcrLanguages.desktopApp()) {
            dir = Path.of(InstallationPathConfig.getPath(), "cache", "javacpp");
        } else if (Files.isWritable(Path.of(System.getProperty("user.home", "")))) {
            return;
        } else {
            dir = Path.of(System.getProperty("java.io.tmpdir"), "stirling-pdf-javacpp");
        }
        System.setProperty(JAVACPP_CACHE_DIR, dir.toAbsolutePath().normalize().toString());
    }

    private boolean loadNatives() {
        try {
            long start = System.nanoTime();
            chooseNativeCache();
            org.bytedeco.javacpp.Loader.load(tesseract.class);
            log.info(
                    "In-process Tesseract {} loaded in {} ms",
                    tesseract.TessVersion().getString(),
                    (System.nanoTime() - start) / 1_000_000);
            return true;
        } catch (Throwable e) {
            // A packaged library can still fail to link, e.g. a blocked unsigned macOS dylib.
            log.warn("In-process Tesseract could not load: {}", e.toString());
            return false;
        }
    }
}
