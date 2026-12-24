package stirling.software.SPDF.controller.api.converters;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.lang.foreign.Arena;
import java.lang.foreign.MemorySegment;
import java.lang.foreign.ValueLayout;
import java.net.URLConnection;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.rendering.ImageType;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.EndpointConfiguration;
import stirling.software.SPDF.config.swagger.MultiFileResponse;
import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.api.converters.ConvertCbrToPdfRequest;
import stirling.software.SPDF.model.api.converters.ConvertCbzToPdfRequest;
import stirling.software.SPDF.model.api.converters.ConvertPdfToCbrRequest;
import stirling.software.SPDF.model.api.converters.ConvertPdfToCbzRequest;
import stirling.software.SPDF.model.api.converters.ConvertToImageRequest;
import stirling.software.SPDF.model.api.converters.ConvertToPdfRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.ConvertApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.tool.ToolArity;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.model.tool.ToolIOCase;
import stirling.software.common.model.tool.ToolIOWhen;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ApplicationContextProvider;
import stirling.software.common.util.CbrUtils;
import stirling.software.common.util.CbzUtils;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.ImageMemoryLimit;
import stirling.software.common.util.PdfToCbrUtils;
import stirling.software.common.util.PdfToCbzUtils;
import stirling.software.common.util.PdfUtils;
import stirling.software.common.util.RegexPatternUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.PdfImageConverter;
import stirling.software.jpdfium.PdfPage;
import stirling.software.jpdfium.internal.PixelFormat;
import stirling.software.jpdfium.internal.RenderedPageView;
import stirling.software.jpdfium.model.ColorType;
import stirling.software.jpdfium.model.ImageFormat;
import stirling.software.jpdfium.model.PageSize;
import stirling.software.jpdfium.model.RenderFlags;
import stirling.software.jpdfium.vips.VipsEncodeOptions;
import stirling.software.jpdfium.vips.VipsEncoder;
import stirling.software.jpdfium.vips.VipsFormat;

@ConvertApi
@Slf4j
@RequiredArgsConstructor
public class ConvertImgPDFController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;
    private final EndpointConfiguration endpointConfiguration;
    private static final Pattern EXTENSION_PATTERN =
            RegexPatternUtils.getInstance().getPattern(RegexPatternUtils.getExtensionRegex());
    private static final String DEFAULT_COMIC_NAME = "comic";
    private static final int MAX_WEBP_SIDE = 16383;
    private static final int WEBP_QUALITY = 100;

    private boolean isGhostscriptEnabled() {
        return endpointConfiguration.isGroupEnabled("Ghostscript");
    }

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/pdf/img",
            resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @MultiFileResponse
    @ToolIO(
            produces = ToolFormat.IMAGE,
            arity = ToolArity.SIMO,
            cases =
                    @ToolIOCase(
                            when = @ToolIOWhen(param = "singleOrMultiple", matches = "single"),
                            produces = ToolFormat.IMAGE,
                            arity = ToolArity.SISO))
    @Operation(
            summary = "Convert PDF to image(s)",
            description =
                    "This endpoint converts a PDF file to image(s) with the specified image format,"
                            + " color type, and DPI. Users can choose to get a single image or multiple"
                            + " images.")
    public ResponseEntity<?> convertToImage(@ModelAttribute ConvertToImageRequest request)
            throws Exception {
        MultipartFile file = request.getFileInput();
        String imageFormat = request.getImageFormat();
        String singleOrMultiple = request.getSingleOrMultiple();
        String colorType = request.getColorType();
        // Spring binds an empty dpi form field to null, which the field default cannot cover
        Integer requestedDpi = request.getDpi();
        int dpi =
                (requestedDpi == null || requestedDpi <= 0)
                        ? ConvertToImageRequest.DEFAULT_DPI
                        : requestedDpi;
        String pageNumbers = request.getPageNumbers();
        boolean includeAnnotations = Boolean.TRUE.equals(request.getIncludeAnnotations());
        byte[] result = null;
        String[] pageOrderArr =
                (pageNumbers != null && !pageNumbers.trim().isEmpty())
                        ? pageNumbers.split(",")
                        : new String[] {"all"};
        ;
        byte[] newPdfBytes = rearrangePdfPages(file, pageOrderArr);

        ImageType colorTypeResult = ImageType.RGB;
        if ("greyscale".equals(colorType) || "grayscale".equals(colorType)) {
            colorTypeResult = ImageType.GRAY;
        } else if ("blackwhite".equals(colorType)) {
            colorTypeResult = ImageType.BINARY;
        }
        boolean singleImage = "single".equals(singleOrMultiple);
        String filename = GeneralUtils.generateFilename(file.getOriginalFilename(), "");

        if ("webp".equalsIgnoreCase(imageFormat)) {
            return convertPdfToWebp(
                    newPdfBytes, colorTypeResult, singleImage, dpi, filename, includeAnnotations);
        }

        result =
                PdfUtils.convertFromPdf(
                        pdfDocumentFactory,
                        newPdfBytes,
                        imageFormat.toUpperCase(Locale.ROOT),
                        colorTypeResult,
                        singleImage,
                        dpi,
                        filename,
                        includeAnnotations);
        if (result == null || result.length == 0) {
            log.error("resultant bytes for {} is null, error converting ", filename);
        }

        if (singleImage) {
            String docName = filename + "." + imageFormat;
            MediaType mediaType = MediaType.parseMediaType(getMediaType(imageFormat));
            return WebResponseUtils.bytesToWebResponse(result, docName, mediaType);
        } else {
            String zipFilename = filename + ".zip";
            return WebResponseUtils.bytesToWebResponse(
                    result, zipFilename, MediaType.APPLICATION_OCTET_STREAM);
        }
    }

    private ResponseEntity<?> convertPdfToWebp(
            byte[] pdfBytes,
            ImageType colorType,
            boolean singleImage,
            int dpi,
            String filename,
            boolean includeAnnotations)
            throws Exception {
        int maxSafeDpi = 500;
        ApplicationProperties properties =
                ApplicationContextProvider.getBean(ApplicationProperties.class);
        if (properties != null && properties.getSystem() != null) {
            maxSafeDpi = properties.getSystem().getMaxDPI();
        }
        if (dpi > maxSafeDpi) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.dpiExceedsLimit",
                    "DPI value {0} exceeds maximum safe limit of {1}. High DPI values can cause"
                            + " memory issues and crashes. Please use a lower DPI value.",
                    dpi,
                    maxSafeDpi);
        }
        if (!PdfImageConverter.canWrite(ImageFormat.WEBP)) {
            throw new IllegalStateException(
                    "WebP encoding is not available on this platform (requires the"
                            + " JPDFium libvips codec)");
        }
        ColorType jpdfiumColorType =
                switch (colorType) {
                    case GRAY -> ColorType.GRAY;
                    case BINARY -> ColorType.BINARY;
                    default -> ColorType.RGB;
                };
        try (PdfDocument document = PdfDocument.open(pdfBytes)) {
            if (singleImage) {
                return convertToSingleWebp(
                        document, dpi, jpdfiumColorType, includeAnnotations, filename);
            }
            return convertToMultipleWebp(
                    document, dpi, jpdfiumColorType, includeAnnotations, filename);
        }
    }

    private ResponseEntity<?> convertToSingleWebp(
            PdfDocument document,
            int dpi,
            ColorType colorType,
            boolean includeAnnotations,
            String filename)
            throws IOException {
        TempFile output = tempFileManager.createManagedTempFile(".webp");
        boolean handedOff = false;
        try {
            renderCombinedWebp(document, dpi, colorType, includeAnnotations, output.getPath());
            ResponseEntity<?> response =
                    WebResponseUtils.fileToWebResponse(
                            output,
                            filename + ".webp",
                            MediaType.parseMediaType(getMediaType("webp")));
            handedOff = true;
            return response;
        } finally {
            if (!handedOff) {
                output.close();
            }
        }
    }

    private ResponseEntity<?> convertToMultipleWebp(
            PdfDocument document,
            int dpi,
            ColorType colorType,
            boolean includeAnnotations,
            String filename)
            throws IOException {
        TempFile zipOutput = tempFileManager.createManagedTempFile(".zip");
        boolean handedOff = false;
        try {
            TempFile pageOutput = tempFileManager.createManagedTempFile(".webp");
            try (ZipOutputStream zos =
                    new ZipOutputStream(Files.newOutputStream(zipOutput.getPath()))) {
                for (int page = 0; page < document.pageCount(); page++) {
                    renderWebpPage(
                            document,
                            page,
                            dpi,
                            colorType,
                            includeAnnotations,
                            pageOutput.getPath());
                    zos.putNextEntry(new ZipEntry("page_" + (page + 1) + ".webp"));
                    Files.copy(pageOutput.getPath(), zos);
                    zos.closeEntry();
                }
            } finally {
                pageOutput.close();
            }
            ResponseEntity<?> response =
                    WebResponseUtils.zipFileToWebResponse(zipOutput, filename + ".zip");
            handedOff = true;
            return response;
        } finally {
            if (!handedOff) {
                zipOutput.close();
            }
        }
    }

    private void renderCombinedWebp(
            PdfDocument document,
            int dpi,
            ColorType colorType,
            boolean includeAnnotations,
            Path outputPath)
            throws IOException {
        int pageCount = document.pageCount();
        int[] pageWidths = new int[pageCount];
        int[] pageHeights = new int[pageCount];
        int maxWidth = 0;
        long totalHeight = 0;
        for (int page = 0; page < pageCount; page++) {
            try (PdfPage pdfPage = document.page(page)) {
                PageSize size = pdfPage.size();
                int width = renderedSide(size.width(), dpi);
                int height = renderedSide(size.height(), dpi);
                pageWidths[page] = width;
                pageHeights[page] = height;
                maxWidth = Math.max(maxWidth, width);
                totalHeight += height;
            }
        }
        ImageMemoryLimit.requireCombinedImageFits(maxWidth, totalHeight);
        long maxSide = Math.max(maxWidth, totalHeight);
        double scale = maxSide > MAX_WEBP_SIDE ? (double) MAX_WEBP_SIDE / maxSide : 1.0;
        int outputWidth = Math.max(1, (int) (maxWidth * scale));
        int outputHeight = Math.max(1, (int) (totalHeight * scale));
        int renderFlags =
                webpRenderFlags(colorType, includeAnnotations) | RenderFlags.REVERSE_BYTE_ORDER;
        try (Arena canvasArena = Arena.ofConfined()) {
            MemorySegment canvas = canvasArena.allocate((long) outputWidth * outputHeight * 4L);
            canvas.fill((byte) 0xFF);
            int y = 0;
            long sourceY = 0;
            for (int page = 0; page < pageCount && y < outputHeight; page++) {
                sourceY += pageHeights[page];
                int endY =
                        page == pageCount - 1
                                ? outputHeight
                                : (int) Math.round(sourceY * (double) outputHeight / totalHeight);
                endY = Math.min(outputHeight, Math.max(y + 1, endY));
                int targetHeight = endY - y;
                int targetWidth =
                        Math.min(
                                outputWidth,
                                Math.max(
                                        1,
                                        (int)
                                                Math.round(
                                                        pageWidths[page]
                                                                * (double) outputWidth
                                                                / maxWidth)));
                int x = (outputWidth - targetWidth) / 2;
                long pageBytes = (long) targetWidth * targetHeight * 4L;
                try (PdfPage pdfPage = document.page(page);
                        Arena pageArena = Arena.ofConfined()) {
                    MemorySegment pagePixels = pageArena.allocate(pageBytes);
                    pagePixels.fill((byte) 0xFF);
                    pdfPage.renderInto(pagePixels, targetWidth, targetHeight, renderFlags);
                    if (colorType == ColorType.BINARY) {
                        applyBinaryThreshold(pagePixels, pageBytes);
                    }
                    long rowBytes = (long) targetWidth * 4L;
                    long canvasStride = (long) outputWidth * 4L;
                    for (int row = 0; row < targetHeight; row++) {
                        MemorySegment.copy(
                                pagePixels,
                                (long) row * rowBytes,
                                canvas,
                                (long) (y + row) * canvasStride + (long) x * 4L,
                                rowBytes);
                    }
                }
                y = endY;
            }
            try (RenderedPageView view =
                    new RenderedPageView(
                            outputWidth,
                            outputHeight,
                            outputWidth * 4,
                            4,
                            PixelFormat.RGBA_STRAIGHT,
                            canvas,
                            null)) {
                VipsEncoder.encodeToFile(view, outputPath, webpEncodeOptions());
            }
        }
    }

    private void renderWebpPage(
            PdfDocument document,
            int page,
            int dpi,
            ColorType colorType,
            boolean includeAnnotations,
            Path outputPath)
            throws IOException {
        try (PdfPage pdfPage = document.page(page)) {
            PageSize size = pdfPage.size();
            int width = renderedSide(size.width(), dpi);
            int height = renderedSide(size.height(), dpi);
            ImageMemoryLimit.requireCombinedImageFits(width, height);
            int stride = Math.multiplyExact(width, 4);
            long pageBytes = (long) stride * height;
            try (Arena arena = Arena.ofConfined()) {
                MemorySegment pixels = arena.allocate(pageBytes);
                pixels.fill((byte) 0xFF);
                pdfPage.renderInto(
                        pixels,
                        width,
                        height,
                        webpRenderFlags(colorType, includeAnnotations)
                                | RenderFlags.REVERSE_BYTE_ORDER);
                if (colorType == ColorType.BINARY) {
                    applyBinaryThreshold(pixels, pageBytes);
                }
                try (RenderedPageView view =
                        new RenderedPageView(
                                width,
                                height,
                                stride,
                                4,
                                PixelFormat.RGBA_STRAIGHT,
                                pixels,
                                null)) {
                    VipsEncoder.encodeToFile(view, outputPath, webpEncodeOptions());
                }
            }
        }
    }

    private static int renderedSide(float points, int dpi) {
        long side = (long) Math.floor(points * (double) dpi / 72.0);
        if (side > Integer.MAX_VALUE) {
            throw new IllegalArgumentException("Page dimension exceeds supported pixel size");
        }
        return (int) Math.max(1L, side);
    }

    private static int webpRenderFlags(ColorType colorType, boolean includeAnnotations) {
        int flags = includeAnnotations ? RenderFlags.ANNOTATIONS : RenderFlags.LCD_TEXT;
        if (colorType == ColorType.GRAY || colorType == ColorType.BINARY) {
            flags |= RenderFlags.GRAYSCALE;
        }
        return flags;
    }

    private static void applyBinaryThreshold(MemorySegment pixels, long byteLength) {
        for (long offset = 0; offset < byteLength; offset += 4) {
            int pixel = pixels.get(ValueLayout.JAVA_INT_UNALIGNED, offset);
            int red = pixel & 0xFF;
            int green = (pixel >>> 8) & 0xFF;
            int blue = (pixel >>> 16) & 0xFF;
            int luminance = (red * 77 + green * 150 + blue * 29) >> 8;
            int value = luminance > 128 ? 0xFF : 0;
            pixels.set(
                    ValueLayout.JAVA_INT_UNALIGNED,
                    offset,
                    (pixel & 0xFF000000) | (value << 16) | (value << 8) | value);
        }
    }

    private static VipsEncodeOptions webpEncodeOptions() {
        return VipsEncodeOptions.builder(VipsFormat.WEBP).quality(WEBP_QUALITY).build();
    }

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/img/pdf",
            resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @StandardPdfResponse
    @ToolIO(
            accepts = ToolFormat.IMAGE,
            imageIOInput = true,
            produces = ToolFormat.PDF,
            arity = ToolArity.MISO)
    @Operation(
            summary = "Convert images to a PDF file",
            description =
                    "This endpoint converts one or more images to a PDF file. Users can specify"
                            + " whether to stretch the images to fit the PDF page, and whether to"
                            + " automatically rotate the images.")
    public ResponseEntity<byte[]> convertToPdf(@ModelAttribute ConvertToPdfRequest request)
            throws IOException {
        MultipartFile[] file = request.getFileInput();
        String fitOption = request.getFitOption();
        String colorType = request.getColorType();
        boolean autoRotate = Boolean.TRUE.equals(request.getAutoRotate());
        // Handle Null entries for formdata
        if (colorType == null || colorType.isBlank()) {
            colorType = "color";
        }
        if (fitOption == null || fitOption.isEmpty()) {
            fitOption = "fillPage";
        }
        // Convert the file to PDF and get the resulting bytes
        byte[] bytes =
                PdfUtils.imageToPdf(file, fitOption, autoRotate, colorType, pdfDocumentFactory);
        return WebResponseUtils.bytesToWebResponse(
                bytes, GeneralUtils.generateFilename(file[0].getOriginalFilename(), ".pdf"));
    }

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/cbz/pdf",
            resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @ToolIO(
            accepts = ToolFormat.CBZ,
            inputExtensions = {"cbz", "zip"},
            produces = ToolFormat.PDF)
    @Operation(
            summary = "Convert CBZ comic book archive to PDF",
            description = "This endpoint converts a CBZ (ZIP) comic book archive to a PDF file.")
    public ResponseEntity<Resource> convertCbzToPdf(@ModelAttribute ConvertCbzToPdfRequest request)
            throws IOException {
        MultipartFile file = request.getFileInput();
        boolean optimizeForEbook = request.isOptimizeForEbook();

        // Disable optimization if Ghostscript is not available
        if (optimizeForEbook && !isGhostscriptEnabled()) {
            log.warn("Ghostscript optimization requested but Ghostscript is not enabled/available");
            optimizeForEbook = false;
        }

        TempFile pdfFile =
                CbzUtils.convertCbzToPdf(
                        file, pdfDocumentFactory, tempFileManager, optimizeForEbook);

        String filename = createConvertedFilename(file.getOriginalFilename(), ".pdf");

        return WebResponseUtils.pdfFileToWebResponse(pdfFile, filename);
    }

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/pdf/cbz",
            resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @ToolIO(produces = ToolFormat.CBZ)
    @Operation(
            summary = "Convert PDF to CBZ comic book archive",
            description = "This endpoint converts a PDF file to a CBZ (ZIP) comic book archive.")
    public ResponseEntity<Resource> convertPdfToCbz(@ModelAttribute ConvertPdfToCbzRequest request)
            throws IOException {
        MultipartFile file = request.getFileInput();
        int dpi = request.getDpi();

        if (dpi <= 0) {
            dpi = 300;
        }

        TempFile cbzFile =
                PdfToCbzUtils.convertPdfToCbz(file, dpi, pdfDocumentFactory, tempFileManager);

        String filename = createConvertedFilename(file.getOriginalFilename(), ".cbz");

        return WebResponseUtils.zipFileToWebResponse(cbzFile, filename);
    }

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/cbr/pdf",
            resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @ToolIO(
            accepts = ToolFormat.CBR,
            inputExtensions = {"cbr", "rar"},
            produces = ToolFormat.PDF)
    @Operation(
            summary = "Convert CBR comic book archive to PDF",
            description = "This endpoint converts a CBR (RAR) comic book archive to a PDF file.")
    public ResponseEntity<?> convertCbrToPdf(@ModelAttribute ConvertCbrToPdfRequest request)
            throws IOException {
        MultipartFile file = request.getFileInput();
        boolean optimizeForEbook = request.isOptimizeForEbook();

        // Disable optimization if Ghostscript is not available
        if (optimizeForEbook && !isGhostscriptEnabled()) {
            log.warn("Ghostscript optimization requested but Ghostscript is not enabled/available");
            optimizeForEbook = false;
        }

        byte[] pdfBytes =
                CbrUtils.convertCbrToPdf(
                        file, pdfDocumentFactory, tempFileManager, optimizeForEbook);

        String filename = createConvertedFilename(file.getOriginalFilename(), ".pdf");

        return WebResponseUtils.bytesToWebResponse(pdfBytes, filename);
    }

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/pdf/cbr",
            resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @ToolIO(produces = ToolFormat.CBR)
    @Operation(
            summary = "Convert PDF to CBR comic book archive",
            description =
                    "This endpoint converts a PDF file to a CBR comic book archive using the local"
                            + " RAR CLI.")
    public ResponseEntity<?> convertPdfToCbr(@ModelAttribute ConvertPdfToCbrRequest request)
            throws IOException {
        MultipartFile file = request.getFileInput();
        int dpi = request.getDpi();

        if (dpi <= 0) {
            dpi = 300;
        }

        byte[] cbrBytes = PdfToCbrUtils.convertPdfToCbr(file, dpi, pdfDocumentFactory);

        String filename = createConvertedFilename(file.getOriginalFilename(), ".cbr");

        return WebResponseUtils.bytesToWebResponse(
                cbrBytes, filename, MediaType.APPLICATION_OCTET_STREAM);
    }

    private String createConvertedFilename(String originalFilename, String suffix) {
        if (originalFilename == null) {
            return GeneralUtils.appendSuffix(DEFAULT_COMIC_NAME, suffix);
        }

        String baseName = EXTENSION_PATTERN.matcher(originalFilename).replaceFirst("");
        if (baseName.isBlank()) {
            baseName = DEFAULT_COMIC_NAME;
        }

        return GeneralUtils.appendSuffix(baseName, suffix);
    }

    private String getMediaType(String imageFormat) {
        String mimeType = URLConnection.guessContentTypeFromName("." + imageFormat);
        return "null".equals(mimeType) ? MediaType.APPLICATION_OCTET_STREAM_VALUE : mimeType;
    }

    /**
     * Rearranges the pages of the given PDF document based on the specified page order.
     *
     * @param pdfFile The MultipartFile of the original PDF file.
     * @param pageOrderArr An array of page numbers indicating the new order.
     * @return A byte array of the rearranged PDF.
     * @throws IOException If an error occurs while processing the PDF.
     */
    private byte[] rearrangePdfPages(MultipartFile pdfFile, String[] pageOrderArr)
            throws IOException {
        // Load the input PDF
        try (PDDocument document = pdfDocumentFactory.load(pdfFile);
                ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            int totalPages = document.getNumberOfPages();
            GeneralUtils.requireValidPageSelection(String.join(",", pageOrderArr), totalPages);
            List<Integer> newPageOrder =
                    GeneralUtils.parsePageList(pageOrderArr, totalPages, false);

            // Create a new list to hold the pages in the new order
            List<PDPage> newPages = new ArrayList<>();
            for (int pageIndex : newPageOrder) {
                newPages.add(document.getPage(pageIndex));
            }

            // Remove all the pages from the original document
            for (int i = document.getNumberOfPages() - 1; i >= 0; i--) {
                document.removePage(i);
            }

            // Add the pages in the new order
            for (PDPage page : newPages) {
                document.addPage(page);
            }

            // Convert PDDocument to byte array
            document.save(baos);
            return baos.toByteArray();
        }
    }
}
