package stirling.software.SPDF.controller.api.misc;

import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdfwriter.compress.CompressParameters;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import com.google.zxing.*;
import com.google.zxing.common.GlobalHistogramBinarizer;
import com.google.zxing.common.HybridBinarizer;

import io.github.pixee.security.Filenames;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.MultiFileResponse;
import stirling.software.SPDF.model.api.misc.AutoSplitPdfRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.Resource;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.tool.ToolArity;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.ImageMemoryLimit;
import stirling.software.common.util.LimitedPDFRenderer;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/misc")
@Tag(
        name = "Misc",
        description =
                """
                Tools that don't fit neatly elsewhere: OCR, compress, repair, flatten, extract images, update metadata, add stamps/page numbers/images, and more.
                These endpoints help fix problem PDFs and prepare them for sharing, storage, or further processing.

                Typical uses:
                • Repair a damaged PDF or remove blank pages
                • Run OCR on scanned PDFs so they become searchable
                • Compress large PDFs for email or web download
                • Extract embedded images or scans
                • Add page numbers, stamps, or overlay an image (e.g. logo, seal)
                • Update PDF metadata (title, author, etc.)
                """)
@Slf4j
@RequiredArgsConstructor
public class AutoSplitPdfController {

    private static final Set<String> VALID_QR_CONTENTS =
            Set.of(
                    "https://github.com/Stirling-Tools/Stirling-PDF",
                    "https://github.com/Frooodle/Stirling-PDF",
                    "https://stirlingpdf.com");

    private static final int MAX_IMAGES_FOR_DIRECT_EXTRACTION = 3;

    // 150 DPI is sufficient for QR code detection — higher wastes memory and CPU
    private static final int QR_DETECTION_DPI = 150;

    // Ceiling for the retry pass. 300 DPI decodes every divider size 500 does, including a 10mm
    // code under blur, noise and skew, at a quarter of the pixels.
    private static final int QR_RETRY_DPI = 300;

    // Max total pixels before we downscale to avoid OOM on getRGB() allocation
    private static final long MAX_IMAGE_PIXELS = 100_000_000L; // ~10000x10000

    // Number of evenly-spaced pixel samples used for the blank image check
    private static final int BLANK_CHECK_SAMPLES = 20;

    private static final Map<DecodeHintType, Object> DECODE_HINTS;

    static {
        DECODE_HINTS = new EnumMap<>(DecodeHintType.class);
        DECODE_HINTS.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        DECODE_HINTS.put(DecodeHintType.ALSO_INVERTED, Boolean.TRUE);
        DECODE_HINTS.put(DecodeHintType.POSSIBLE_FORMATS, List.of(BarcodeFormat.QR_CODE));
    }

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;
    private final ApplicationProperties applicationProperties;

    /**
     * Downscale an image if it exceeds the maximum pixel count. Scales uniformly based on the
     * pixel-count ratio so both portrait and landscape images are handled correctly.
     */
    private static BufferedImage downscaleIfNeeded(BufferedImage image) {
        long totalPixels = (long) image.getWidth() * image.getHeight();
        if (totalPixels <= MAX_IMAGE_PIXELS) {
            return image;
        }
        double scale = Math.sqrt((double) MAX_IMAGE_PIXELS / totalPixels);
        int newWidth = Math.max(1, (int) (image.getWidth() * scale));
        int newHeight = Math.max(1, (int) (image.getHeight() * scale));
        log.debug(
                "Downscaling image from {}x{} to {}x{} for QR detection",
                image.getWidth(),
                image.getHeight(),
                newWidth,
                newHeight);
        BufferedImage scaled = new BufferedImage(newWidth, newHeight, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = scaled.createGraphics();
        g.drawImage(image, 0, 0, newWidth, newHeight, null);
        g.dispose();
        return scaled;
    }

    /**
     * Quick check whether an image appears to be blank (single solid colour). Samples pixels at
     * evenly-spaced positions — if all samples match the first pixel the image is almost certainly
     * blank (e.g. a masked image that returned solid white).
     */
    private static boolean isBlankImage(int[] pixels) {
        if (pixels.length == 0) return true;
        int first = pixels[0];
        int step = Math.max(1, pixels.length / BLANK_CHECK_SAMPLES);
        for (int i = step; i < pixels.length; i += step) {
            if (pixels[i] != first) {
                return false;
            }
        }
        return true;
    }

    /**
     * Try to decode a QR code from pre-extracted RGB pixel data using multiple binarization
     * strategies. Returns the decoded text or null.
     *
     * <p>Strategy 1: HybridBinarizer — good for variable brightness (digital PDFs).
     *
     * <p>Strategy 2: GlobalHistogramBinarizer — better for scanned/noisy images with uniform
     * lighting, and for QR codes with embedded logos that confuse the hybrid approach.
     */
    private static String tryDecodeQR(int[] pixels, int width, int height) {
        RGBLuminanceSource source = new RGBLuminanceSource(width, height, pixels);
        MultiFormatReader reader = new MultiFormatReader();

        // Strategy 1: HybridBinarizer — good for variable brightness (digital PDFs)
        try {
            BinaryBitmap bitmap = new BinaryBitmap(new HybridBinarizer(source));
            Result result = reader.decode(bitmap, DECODE_HINTS);
            log.debug("QR detected via HybridBinarizer: '{}'", result.getText());
            return result.getText();
        } catch (NotFoundException e) {
            // continue
        }

        // Strategy 2: GlobalHistogramBinarizer — better for scanned/noisy images
        try {
            BinaryBitmap bitmap = new BinaryBitmap(new GlobalHistogramBinarizer(source));
            Result result = reader.decode(bitmap, DECODE_HINTS);
            log.debug("QR detected via GlobalHistogramBinarizer: '{}'", result.getText());
            return result.getText();
        } catch (NotFoundException e) {
            return null;
        }
    }

    /**
     * Attempt to decode a QR code from a BufferedImage. Handles downscaling for oversized images
     * and skips blank images early.
     */
    private static String decodeQRCode(BufferedImage bufferedImage) {
        bufferedImage = downscaleIfNeeded(bufferedImage);

        int width = bufferedImage.getWidth();
        int height = bufferedImage.getHeight();
        int[] pixels = new int[width * height];
        bufferedImage.getRGB(0, 0, width, height, pixels, 0, width);

        // Skip blank images early (e.g. masked images that decode to solid white)
        if (isBlankImage(pixels)) {
            log.debug("Skipping blank {}x{} image", width, height);
            return null;
        }

        return tryDecodeQR(pixels, width, height);
    }

    /** Count the number of images embedded in a page's resources. */
    private static int countPageImages(PDPage page) {
        if (page.getResources() == null || page.getResources().getXObjectNames() == null) {
            return 0;
        }
        int count = 0;
        for (COSName name : page.getResources().getXObjectNames()) {
            if (page.getResources().isImageXObject(name)) {
                count++;
            }
        }
        return count;
    }

    /**
     * Extract images directly from a page's resources and check each for a QR code. Returns the QR
     * code text if found, null otherwise.
     */
    private static String checkPageImagesDirect(PDPage page) throws IOException {
        if (page.getResources() == null || page.getResources().getXObjectNames() == null) {
            return null;
        }
        for (COSName name : page.getResources().getXObjectNames()) {
            if (!page.getResources().isImageXObject(name)) {
                continue;
            }
            PDImageXObject imageObject = (PDImageXObject) page.getResources().getXObject(name);
            if (!ImageMemoryLimit.embeddedImageFits(imageObject)) {
                log.warn("Skipping embedded image '{}': over the image limit", name.getName());
                continue;
            }

            String result = decodeQRCode(imageObject.getImage());
            if (result != null) {
                return result;
            }
        }
        return null;
    }

    /**
     * Render the full page to an image and scan it for a QR code. Tries a low DPI first (fast, low
     * memory) and only retries at {@link #QR_RETRY_DPI} if detection fails. The first rendered
     * image is released before the retry to allow GC to reclaim it.
     */
    private String checkPageByRendering(PDFRenderer pdfRenderer, int pageNum) throws IOException {
        log.debug("Rendering page {} at {} DPI for QR detection", pageNum + 1, QR_DETECTION_DPI);

        BufferedImage bim =
                ExceptionUtils.handleOomRendering(
                        pageNum + 1,
                        QR_DETECTION_DPI,
                        () -> pdfRenderer.renderImageWithDPI(pageNum, QR_DETECTION_DPI));
        String result = decodeQRCode(bim);
        bim = null; // allow GC before potential high-DPI retry

        if (result == null) {
            int retryDpi = Math.min(getSystemMaxDpi(), QR_RETRY_DPI);
            if (retryDpi > QR_DETECTION_DPI) {
                log.debug(
                        "Retrying page {} at {} DPI (low-DPI detection failed)",
                        pageNum + 1,
                        retryDpi);
                BufferedImage highRes =
                        ExceptionUtils.handleOomRendering(
                                pageNum + 1,
                                retryDpi,
                                () -> pdfRenderer.renderImageWithDPI(pageNum, retryDpi));
                result = decodeQRCode(highRes);
            }
        }
        return result;
    }

    private int getSystemMaxDpi() {
        if (applicationProperties != null && applicationProperties.getSystem() != null) {
            return applicationProperties.getSystem().getMaxDPI();
        }
        return QR_DETECTION_DPI;
    }

    @POST
    @Path("/auto-split-pdf")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @MultiFileResponse
    @ToolIO(produces = ToolFormat.PDF, arity = ToolArity.SIMO)
    @Operation(
            summary = "Split a PDF at Stirling QR-code divider pages",
            description =
                    "Splits at each divider page and returns a zip of the parts. Divider"
                            + " pages are dropped except a divider on page 1, which is retained."
                            + " duplexMode=true also drops each divider's back page, including"
                            + " when the divider is retained. With no dividers you get one file; use split-pages or"
                            + " split-by-size-or-count instead.")
    public ResponseEntity<Resource> autoSplitPdf(@BeanParam AutoSplitPdfRequest request)
            throws IOException {
        MultipartFile file = request.getFileInput();
        boolean duplexMode = Boolean.TRUE.equals(request.getDuplexMode());

        log.info(
                "Auto-split starting: filename='{}', size={} bytes, duplexMode={}",
                file.getOriginalFilename(),
                file.getSize(),
                duplexMode);

        List<PDDocument> splitDocuments = new ArrayList<>();
        TempFile outputTempFile = new TempFile(tempFileManager, ".zip");
        try (InputStream in = file.getInputStream();
                PDDocument document = pdfDocumentFactory.load(in)) {
            int totalPages = document.getNumberOfPages();
            log.info("PDF loaded, totalPages={}", totalPages);

            PDFRenderer pdfRenderer = new LimitedPDFRenderer(document);
            pdfRenderer.setSubsamplingAllowed(true);

            for (int page = 0; page < totalPages; ++page) {
                PDPage pdPage = document.getPage(page);
                int imageCount = countPageImages(pdPage);

                String qrResult;
                if (imageCount > 0 && imageCount <= MAX_IMAGES_FOR_DIRECT_EXTRACTION) {
                    // Try extracting images directly from the PDF (faster, avoids rendering)
                    qrResult = checkPageImagesDirect(pdPage);
                    if (qrResult == null) {
                        // Fall back to rendering — the image may use masking/compositing
                        // that getImage() doesn't resolve, or the QR may be vector-drawn
                        qrResult = checkPageByRendering(pdfRenderer, page);
                    }
                } else {
                    // Too many images or no images — render the full page
                    qrResult = checkPageByRendering(pdfRenderer, page);
                }

                boolean isValidQrCode = qrResult != null && VALID_QR_CONTENTS.contains(qrResult);
                if (isValidQrCode) {
                    log.info(
                            "Page {}/{} contains QR divider ('{}')",
                            page + 1,
                            totalPages,
                            qrResult);
                }

                if (isValidQrCode && page != 0) {
                    splitDocuments.add(new PDDocument());
                }

                if (!splitDocuments.isEmpty() && !isValidQrCode) {
                    splitDocuments.getLast().addPage(document.getPage(page));
                } else if (page == 0) {
                    PDDocument firstDocument = new PDDocument();
                    firstDocument.addPage(document.getPage(page));
                    splitDocuments.add(firstDocument);
                }

                if (duplexMode && isValidQrCode) {
                    page++; // skip back of divider page
                }
            }

            splitDocuments.removeIf(pdDocument -> pdDocument.getNumberOfPages() == 0);
            log.info("Split complete, {} output documents", splitDocuments.size());

            String filename =
                    GeneralUtils.removeExtension(
                            Filenames.toSimpleFileName(file.getOriginalFilename()));

            // Stream split documents directly into zip — avoids holding all PDFs in memory
            try (OutputStream fileOut = Files.newOutputStream(outputTempFile.getPath());
                    ZipOutputStream zipOut = new ZipOutputStream(fileOut)) {
                for (int i = 0; i < splitDocuments.size(); i++) {
                    String fileName = filename + "_" + (i + 1) + ".pdf";
                    zipOut.putNextEntry(new ZipEntry(fileName));
                    // NO_COMPRESSION: split docs are built by addPage()-ing pages copied from the
                    // source document. PDFBox 3.0.7's compressed writer (PDFBOX-6203) drops shared
                    // resources imported across documents, corrupting fonts. Revert once on 3.0.8.
                    splitDocuments.get(i).save(zipOut, CompressParameters.NO_COMPRESSION);
                    zipOut.closeEntry();
                }
            }

            return WebResponseUtils.zipFileToWebResponse(outputTempFile, filename + ".zip");

        } catch (Exception e) {
            outputTempFile.close();
            log.error("Error in auto split", e);
            throw e;
        } finally {
            for (PDDocument splitDoc : splitDocuments) {
                try {
                    splitDoc.close();
                } catch (IOException e) {
                    log.error("Error closing split PDDocument", e);
                }
            }
        }
    }
}
