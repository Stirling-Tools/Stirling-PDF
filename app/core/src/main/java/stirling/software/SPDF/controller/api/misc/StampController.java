package stirling.software.SPDF.controller.api.misc;

import java.awt.*;
import java.awt.image.BufferedImage;
import java.beans.PropertyEditorSupport;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.EnumMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.imageio.ImageIO;

import org.apache.commons.io.IOUtils;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDType0Font;
import org.apache.pdfbox.pdmodel.font.PDVectorFont;
import org.apache.pdfbox.pdmodel.graphics.image.LosslessFactory;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import org.apache.pdfbox.pdmodel.graphics.state.PDExtendedGraphicsState;
import org.apache.pdfbox.util.Matrix;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.WebDataBinder;
import org.springframework.web.bind.annotation.InitBinder;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.EncodeHintType;
import com.google.zxing.WriterException;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.QRCodeWriter;
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;

import stirling.software.SPDF.model.api.misc.AddStampRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.MiscApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.RegexPatternUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;

@MiscApi
@RequiredArgsConstructor
public class StampController {

    private static final Pattern NEWLINE_PATTERN = Pattern.compile("\\r?\\n");
    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    private static final int MAX_DATE_FORMAT_LENGTH = 50;
    private static final Pattern SAFE_DATE_FORMAT_PATTERN =
            Pattern.compile("^[yMdHhmsS/\\-:\\s.,'+EGuwWDFzZXa]+$");
    private static final Pattern CUSTOM_DATE_PATTERN = Pattern.compile("@date\\{([^}]{1,50})\\}");
    // Placeholder for escaped @ symbol (using Unicode private use area)
    private static final String ESCAPED_AT_PLACEHOLDER = "\uE000ESCAPED_AT\uE000";
    // Counted in UTF-8 bytes, the unit QR byte mode is limited by. Must stay in sync with
    // MAX_QR_CONTENT_BYTES in the frontend's useAddStampParameters.ts.
    private static final int MAX_QR_CONTENT_BYTES = 1000;
    private static final int QR_QUIET_ZONE_MODULES = 4;

    /**
     * Initialize data binder for multipart file uploads. This method registers a custom editor for
     * MultipartFile to handle file uploads. It sets the MultipartFile to null if the uploaded file
     * is empty. This is necessary to avoid binding errors when the file is not present.
     */
    @InitBinder
    public void initBinder(WebDataBinder binder) {
        binder.registerCustomEditor(
                MultipartFile.class,
                new PropertyEditorSupport() {
                    @Override
                    public void setAsText(String text) throws IllegalArgumentException {
                        setValue(null);
                    }
                });
    }

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/add-stamp",
            resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Add stamp to a PDF file",
            description =
                    "This endpoint adds a stamp to a given PDF file. Users can specify the stamp"
                            + " type (text, image or qr), rotation, opacity, width spacer, and height spacer.")
    public ResponseEntity<Resource> addStamp(@ModelAttribute AddStampRequest request)
            throws IOException, Exception {
        MultipartFile pdfFile = request.getFileInput();
        String pdfFileName = pdfFile.getOriginalFilename();
        if (pdfFileName.contains("..") || pdfFileName.startsWith("/")) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalid.filepath", "Invalid PDF file path: " + pdfFileName);
        }

        String stampText = request.getStampText();
        MultipartFile stampImage = request.getStampImage();
        String stampType = resolveStampType(request.getStampType(), stampImage);
        if ("text".equalsIgnoreCase(stampType) && (stampText == null || stampText.isBlank())) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.stamp.text.required",
                    "Stamp text must be provided when stamp type is 'text'");
        }
        if ("image".equalsIgnoreCase(stampType)) {
            if ((stampImage == null || stampImage.isEmpty())) {
                throw ExceptionUtils.createIllegalArgumentException(
                        "error.stamp.image.required",
                        "Stamp image file must be provided when stamp type is 'image'");
            }
            String stampImageName = stampImage.getOriginalFilename();
            if (stampImageName == null
                    || stampImageName.contains("..")
                    || stampImageName.startsWith("/")) {
                throw ExceptionUtils.createIllegalArgumentException(
                        "error.invalidFormat",
                        "Invalid {0} format: {1}",
                        "stamp image file path",
                        stampImageName);
            }
        } else if ("qr".equalsIgnoreCase(stampType)) {
            requireEncodableQrContent(stampText);
        }
        String alphabet = request.getAlphabet();
        float fontSize = request.getFontSize();
        float rotation = request.getRotation();
        float opacity = request.getOpacity();
        int position = request.getPosition(); // Updated to use 1-9 positioning logic
        float overrideX = request.getOverrideX(); // New field for X override
        float overrideY = request.getOverrideY(); // New field for Y override

        String customColor = request.getCustomColor();
        float marginFactor =
                switch (request.getCustomMargin().toLowerCase(Locale.ROOT)) {
                    case "small" -> 0.02f;
                    case "medium" -> 0.035f;
                    case "large" -> 0.05f;
                    case "x-large" -> 0.075f;
                    default -> 0.035f;
                };

        // Load the input PDF
        try (PDDocument document = pdfDocumentFactory.load(pdfFile)) {

            List<Integer> pageNumbers = request.getPageNumbersList(document, true);
            // CJK fonts are several MB, so load once per document rather than per page.
            PDFont stampFont =
                    "text".equalsIgnoreCase(stampType) ? loadStampFont(document, alphabet) : null;

            for (int pageIndex : pageNumbers) {
                int zeroBasedIndex = pageIndex - 1;
                if (zeroBasedIndex >= 0 && zeroBasedIndex < document.getNumberOfPages()) {
                    PDPage page = document.getPage(zeroBasedIndex);
                    PDRectangle pageSize = page.getMediaBox();
                    float margin = marginFactor * (pageSize.getWidth() + pageSize.getHeight()) / 2;

                    // Encoded before the content stream opens so a rejected expansion cannot
                    // leave a half-written stream on the page.
                    BitMatrix qrMatrix = null;
                    if ("qr".equalsIgnoreCase(stampType)) {
                        String qrContent =
                                processStampText(
                                        stampText,
                                        pageIndex,
                                        document.getNumberOfPages(),
                                        pdfFileName,
                                        document);
                        requireEncodableQrContent(qrContent);
                        qrMatrix = encodeQrCode(qrContent);
                    }

                    PDPageContentStream contentStream =
                            new PDPageContentStream(
                                    document,
                                    page,
                                    PDPageContentStream.AppendMode.APPEND,
                                    true,
                                    true);

                    PDExtendedGraphicsState graphicsState = new PDExtendedGraphicsState();
                    graphicsState.setNonStrokingAlphaConstant(opacity);
                    contentStream.setGraphicsStateParameters(graphicsState);

                    if ("text".equalsIgnoreCase(stampType)) {
                        addTextStamp(
                                contentStream,
                                stampText,
                                document,
                                page,
                                rotation,
                                position,
                                fontSize,
                                stampFont,
                                overrideX,
                                overrideY,
                                margin,
                                customColor,
                                pageIndex,
                                pdfFileName);
                    } else if ("image".equalsIgnoreCase(stampType)) {
                        addImageStamp(
                                contentStream,
                                stampImage,
                                document,
                                page,
                                rotation,
                                position,
                                fontSize,
                                overrideX,
                                overrideY,
                                margin);
                    } else if (qrMatrix != null) {
                        addQrStamp(
                                contentStream,
                                qrMatrix,
                                page,
                                rotation,
                                position,
                                fontSize,
                                overrideX,
                                overrideY,
                                margin);
                    }

                    contentStream.close();
                }
            }
            // Return the stamped PDF as a response
            return WebResponseUtils.pdfDocToWebResponse(
                    document,
                    GeneralUtils.generateFilename(pdfFile.getOriginalFilename(), ".pdf"),
                    tempFileManager);
        }
    }

    private static String resolveStampType(String stampType, MultipartFile stampImage) {
        if (stampType == null || stampType.isBlank()) {
            return stampImage != null && !stampImage.isEmpty() ? "image" : "text";
        }
        if (!"text".equalsIgnoreCase(stampType)
                && !"image".equalsIgnoreCase(stampType)
                && !"qr".equalsIgnoreCase(stampType)) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.stamp.type.invalid",
                    "Invalid stampType ''{0}'': must be ''text'', ''image'' or ''qr''",
                    stampType);
        }
        return stampType;
    }

    private PDFont loadStampFont(PDDocument document, String alphabet) throws IOException {
        String resourceDir =
                switch (alphabet) {
                    case "arabic" -> "static/fonts/NotoSansArabic-Regular.ttf";
                    case "japanese" -> "static/fonts/NotoSansJP-Regular.ttf";
                    case "korean" -> "static/fonts/NotoSansKR-Regular.ttf";
                    case "chinese" -> "static/fonts/NotoSansSC-Regular.ttf";
                    case "thai" -> "static/fonts/NotoSansThai-Regular.ttf";
                    default -> "static/fonts/NotoSans-Regular.ttf";
                };
        ClassPathResource classPathResource = new ClassPathResource(resourceDir);
        String fileExtension = resourceDir.substring(resourceDir.lastIndexOf('.'));
        try (TempFile tempFileWrapper = new TempFile(tempFileManager, fileExtension)) {
            File tempFile = tempFileWrapper.getFile();
            try (InputStream is = classPathResource.getInputStream();
                    FileOutputStream os = new FileOutputStream(tempFile)) {
                IOUtils.copy(is, os);
            }
            return PDType0Font.load(document, tempFile);
        }
    }

    private void addTextStamp(
            PDPageContentStream contentStream,
            String stampText,
            PDDocument document,
            PDPage page,
            float rotation,
            int position, // 1-9 positioning logic
            float fontSize,
            PDFont font,
            float overrideX, // X override
            float overrideY, // Y override
            float margin,
            String colorString,
            int currentPageNumber,
            String filename)
            throws IOException {
        Color redactColor;
        try {
            if (!colorString.startsWith("#")) {
                colorString = "#" + colorString;
            }
            redactColor = Color.decode(colorString);
        } catch (NumberFormatException e) {
            redactColor = Color.LIGHT_GRAY;
        }

        contentStream.setNonStrokingColor(redactColor);

        int pageCount = document.getNumberOfPages();

        String processedStampText =
                processStampText(stampText, currentPageNumber, pageCount, filename, document);

        String normalizedText =
                RegexPatternUtils.getInstance()
                        .getEscapedNewlinePattern()
                        .matcher(processedStampText)
                        .replaceAll("\n");
        String[] lines = NEWLINE_PATTERN.split(normalizedText);

        PDRectangle pageSize = page.getMediaBox();

        // Use fontSize directly (default 40 if not specified)
        float effectiveFontSize = fontSize > 0 ? fontSize : 40f;

        contentStream.setFont(font, effectiveFontSize);

        // Calculate dynamic line height based on font ascent and descent
        float ascent = font.getFontDescriptor().getAscent();
        float descent = font.getFontDescriptor().getDescent();
        float lineHeight = ((ascent - descent) / 1000) * effectiveFontSize;

        float maxLineWidth = 0;
        for (String line : lines) {
            float lineWidth = calculateTextWidth(line, font, effectiveFontSize);
            if (lineWidth > maxLineWidth) {
                maxLineWidth = lineWidth;
            }
        }

        float totalTextHeight = lines.length * lineHeight;

        float x, y;

        if (overrideX >= 0 && overrideY >= 0) {
            x = overrideX;
            y = overrideY;
        } else {
            x = calculatePositionX(pageSize, position, maxLineWidth, margin);
            if ((position - 1) / 3 == 0) {
                // A rotated top-row block can reach past the page's left or right edge.
                double[] horizontal =
                        calculateHorizontalExtent(lines, font, effectiveFontSize, rotation);
                float minOrigin = pageSize.getLowerLeftX() - (float) horizontal[0];
                float maxOrigin = pageSize.getUpperRightX() - (float) horizontal[1];
                // A block wider than the page cannot fit; keep the requested alignment then.
                if (minOrigin <= maxOrigin) {
                    x = Math.max(minOrigin, Math.min(maxOrigin, x));
                }
            }
            float topExtent =
                    calculateTopExtent(lines, font, effectiveFontSize, rotation, lineHeight);
            y = calculatePositionY(pageSize, position, totalTextHeight, margin, topExtent);
        }

        contentStream.beginText();
        for (int i = 0; i < lines.length; i++) {
            String line = lines[i];
            // Set the text matrix for each line with rotation
            contentStream.setTextMatrix(
                    Matrix.getRotateInstance(Math.toRadians(rotation), x, y - (i * lineHeight)));
            contentStream.showText(line);
        }
        contentStream.endText();
    }

    /**
     * Process stamp text by replacing all @commands with their actual values. Supported commands:
     *
     * <p>Date & Time:
     *
     * <ul>
     *   <li>@date - Current date (YYYY-MM-DD)
     *   <li>@time - Current time (HH:mm:ss)
     *   <li>@datetime - Current date and time (YYYY-MM-DD HH:mm:ss)
     *   <li>@date{format} - Custom date/time format (e.g., @date{dd/MM/yyyy})
     *   <li>@year - Current year (4 digits)
     *   <li>@month - Current month (01-12)
     *   <li>@day - Current day of month (01-31)
     * </ul>
     *
     * <p>Page Information:
     *
     * <ul>
     *   <li>@page_number or @page - Current page number
     *   <li>@total_pages or @page_count - Total number of pages
     * </ul>
     *
     * <p>File Information:
     *
     * <ul>
     *   <li>@filename - Original filename (without extension)
     *   <li>@filename_full - Original filename (with extension)
     * </ul>
     *
     * <p>Document Metadata:
     *
     * <ul>
     *   <li>@author - Document author (from PDF metadata)
     *   <li>@title - Document title (from PDF metadata)
     *   <li>@subject - Document subject (from PDF metadata)
     * </ul>
     *
     * <p>Other:
     *
     * <ul>
     *   <li>@uuid - Short unique identifier (8 characters)
     * </ul>
     */
    private String processStampText(
            String stampText,
            int currentPageNumber,
            int totalPages,
            String filename,
            PDDocument document) {
        if (stampText == null || stampText.isEmpty()) {
            return "";
        }

        // Handle escaped @@ sequences first - replace with placeholder to preserve literal @
        String result = stampText.replace("@@", ESCAPED_AT_PLACEHOLDER);

        LocalDateTime now = LocalDateTime.now();
        String currentDate = now.toLocalDate().toString();
        String currentTime = now.toLocalTime().format(DateTimeFormatter.ofPattern("HH:mm:ss"));
        String currentDateTime = now.format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"));

        String filenameWithoutExt = filename != null ? filename : "";
        if (filename != null && filename.contains(".")) {
            int lastDot = filename.lastIndexOf('.');
            if (lastDot > 0) { // Ensure there's actually a name before the dot
                filenameWithoutExt = filename.substring(0, lastDot);
            }
        }

        String author = "";
        String title = "";
        String subject = "";
        if (document != null && document.getDocumentInformation() != null) {
            var info = document.getDocumentInformation();
            author = info.getAuthor() != null ? info.getAuthor() : "";
            title = info.getTitle() != null ? info.getTitle() : "";
            subject = info.getSubject() != null ? info.getSubject() : "";
        }

        String uuid = UUID.randomUUID().toString().substring(0, 8);

        // Process @date{format} with custom format first (must be before simple @date)
        Matcher matcher = CUSTOM_DATE_PATTERN.matcher(result);
        StringBuilder sb = new StringBuilder();
        while (matcher.find()) {
            String format = matcher.group(1);
            String replacement = processCustomDateFormat(format, now);
            matcher.appendReplacement(sb, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(sb);
        result = sb.toString();

        result =
                result.replace("@datetime", currentDateTime)
                        .replace("@date", currentDate)
                        .replace("@time", currentTime)
                        .replace("@year", String.valueOf(now.getYear()))
                        .replace("@month", String.format("%02d", now.getMonthValue()))
                        .replace("@day", String.format("%02d", now.getDayOfMonth()))
                        .replace("@page_number", String.valueOf(currentPageNumber))
                        .replace(
                                "@page_count", String.valueOf(totalPages)) // Must come before @page
                        .replace("@total_pages", String.valueOf(totalPages))
                        .replace(
                                "@page",
                                String.valueOf(currentPageNumber)) // Must come after @page_count
                        .replace("@filename_full", filename != null ? filename : "")
                        .replace("@filename", filenameWithoutExt)
                        .replace("@author", author)
                        .replace("@title", title)
                        .replace("@subject", subject)
                        .replace("@uuid", uuid);

        result = result.replace(ESCAPED_AT_PLACEHOLDER, "@");

        return result;
    }

    private String processCustomDateFormat(String format, LocalDateTime now) {
        if (format == null || format.length() > MAX_DATE_FORMAT_LENGTH) {
            return "[invalid format: too long]";
        }

        if (!SAFE_DATE_FORMAT_PATTERN.matcher(format).matches()) {
            return "[invalid format]";
        }

        try {
            return now.format(DateTimeFormatter.ofPattern(format));
        } catch (IllegalArgumentException e) {
            return "[invalid format: " + format + "]";
        }
    }

    private void addImageStamp(
            PDPageContentStream contentStream,
            MultipartFile stampImage,
            PDDocument document,
            PDPage page,
            float rotation,
            int position, // 1-9 positioning logic
            float fontSize,
            float overrideX,
            float overrideY,
            float margin)
            throws IOException {

        // Load the stamp image
        BufferedImage image = ImageIO.read(stampImage.getInputStream());
        if (image == null) {
            throw ExceptionUtils.createIllegalArgumentException(
                    ExceptionUtils.ErrorCode.INVALID_ARGUMENT,
                    "stampImage",
                    "must be a supported image");
        }

        // Compute width based on original aspect ratio
        float aspectRatio = (float) image.getWidth() / (float) image.getHeight();

        // Desired physical height (in PDF points)
        float desiredPhysicalHeight = fontSize;

        // Desired physical width based on the aspect ratio
        float desiredPhysicalWidth = desiredPhysicalHeight * aspectRatio;

        // Convert the BufferedImage to PDImageXObject
        PDImageXObject xobject = LosslessFactory.createFromImage(document, image);

        enterStampBox(
                contentStream,
                page,
                rotation,
                position,
                desiredPhysicalWidth,
                desiredPhysicalHeight,
                overrideX,
                overrideY,
                margin);
        contentStream.drawImage(xobject, 0, 0, desiredPhysicalWidth, desiredPhysicalHeight);
        contentStream.restoreGraphicsState();
    }

    /**
     * Rejects QR content that is blank or over the byte limit. Applied to the raw text and again to
     * each page's expansion, since a placeholder can resolve to nothing (@author with no metadata)
     * or grow the text past the limit (@filename).
     */
    private static void requireEncodableQrContent(String content) {
        if (content == null || content.isBlank()) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.stamp.qr.required",
                    "Stamp text must be provided when stamp type is 'qr'");
        }
        if (content.getBytes(StandardCharsets.UTF_8).length > MAX_QR_CONTENT_BYTES) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.stamp.qr.tooLong",
                    "QR code content must be at most {0} bytes of UTF-8 text",
                    MAX_QR_CONTENT_BYTES);
        }
    }

    private BitMatrix encodeQrCode(String content) {
        Map<EncodeHintType, Object> hints = new EnumMap<>(EncodeHintType.class);
        hints.put(EncodeHintType.CHARACTER_SET, "UTF-8");
        hints.put(EncodeHintType.ERROR_CORRECTION, ErrorCorrectionLevel.M);
        hints.put(EncodeHintType.MARGIN, QR_QUIET_ZONE_MODULES);
        try {
            return new QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, 0, 0, hints);
        } catch (WriterException e) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.stamp.qr.tooLong", "QR code content is too long to encode");
        }
    }

    /**
     * Draws the QR code as filled vector modules on a white square of {@code size} points, so it
     * stays sharp at any zoom.
     */
    private void addQrStamp(
            PDPageContentStream contentStream,
            BitMatrix matrix,
            PDPage page,
            float rotation,
            int position,
            float size,
            float overrideX,
            float overrideY,
            float margin)
            throws IOException {
        // Fall back the same way text stamps do when no usable size is given.
        float effectiveSize = size > 0 ? size : 40f;
        enterStampBox(
                contentStream,
                page,
                rotation,
                position,
                effectiveSize,
                effectiveSize,
                overrideX,
                overrideY,
                margin);
        contentStream.setNonStrokingColor(Color.WHITE);
        contentStream.addRect(0, 0, effectiveSize, effectiveSize);
        contentStream.fill();

        int modules = matrix.getWidth();
        float moduleSize = effectiveSize / modules;
        contentStream.setNonStrokingColor(Color.BLACK);
        for (int row = 0; row < modules; row++) {
            float y = effectiveSize - (row + 1) * moduleSize;
            int col = 0;
            while (col < modules) {
                if (!matrix.get(col, row)) {
                    col++;
                    continue;
                }
                int runStart = col;
                while (col < modules && matrix.get(col, row)) {
                    col++;
                }
                contentStream.addRect(
                        runStart * moduleSize, y, (col - runStart) * moduleSize, moduleSize);
            }
        }
        contentStream.fill();
        contentStream.restoreGraphicsState();
    }

    /**
     * Saves the graphics state and maps the box (0,0)-(width,height) onto the stamp's placement on
     * the page, rotated about its lower-left corner. The caller draws inside that box and must then
     * call {@code restoreGraphicsState()}.
     */
    private void enterStampBox(
            PDPageContentStream contentStream,
            PDPage page,
            float rotation,
            int position,
            float desiredPhysicalWidth,
            float desiredPhysicalHeight,
            float overrideX,
            float overrideY,
            float margin)
            throws IOException {
        PDRectangle pageSize = page.getMediaBox();
        float x, y;

        if (overrideX >= 0 && overrideY >= 0) {
            // Use override values if provided
            x = overrideX;
            y = overrideY;
        } else {
            x = calculatePositionX(pageSize, position, desiredPhysicalWidth, margin);
            // drawImage() places the lower-left corner at (x, y); use image-specific Y logic
            y = calculateImagePositionY(pageSize, position, desiredPhysicalHeight, margin);
        }

        float llx = pageSize.getLowerLeftX();
        float lly = pageSize.getLowerLeftY();
        float urx = pageSize.getUpperRightX();
        float ury = pageSize.getUpperRightY();
        float xMax = Math.max(llx, urx - desiredPhysicalWidth);
        float yMax = Math.max(lly, ury - desiredPhysicalHeight);
        x = Math.min(xMax, Math.max(llx, x));
        y = Math.min(yMax, Math.max(lly, y));

        contentStream.saveGraphicsState();
        contentStream.transform(Matrix.getTranslateInstance(x, y));
        contentStream.transform(Matrix.getRotateInstance(Math.toRadians(rotation), 0, 0));
    }

    private float calculatePositionX(
            PDRectangle pageSize, int position, float contentWidth, float margin) {
        float llx = pageSize.getLowerLeftX();
        float urx = pageSize.getUpperRightX();
        return switch (position % 3) {
            case 1: // Left
                yield llx + margin;
            case 2: // Center
                yield llx + (pageSize.getWidth() - contentWidth) / 2;
            case 0: // Right
                yield urx - contentWidth - margin;
            default:
                yield 0;
        };
    }

    private float calculateImagePositionY(
            PDRectangle pageSize, int position, float imageHeight, float margin) {
        float lly = pageSize.getLowerLeftY();
        float pageHeight = pageSize.getHeight();
        float ury = pageSize.getUpperRightY();
        return switch ((position - 1) / 3) {
            case 0: // Top - upper image edge flush below top margin
                yield ury - margin - imageHeight;
            case 1: // Middle - center image on page
                yield lly + (pageHeight - imageHeight) / 2;
            case 2: // Bottom - lower image edge at bottom margin
                yield lly + margin;
            default:
                yield lly;
        };
    }

    private float calculatePositionY(
            PDRectangle pageSize, int position, float height, float margin, float topExtent) {
        return switch ((position - 1) / 3) {
            case 0: // Top - keep the highest point of the text block below the top margin
                yield pageSize.getUpperRightY() - margin - topExtent;
            case 1: // Middle - center of text block at page center
                yield (pageSize.getHeight() + height) / 2;
            case 2: // Bottom - first line positioned so last line is at bottom margin
                yield pageSize.getLowerLeftY() + margin + height;
            default:
                yield 0;
        };
    }

    /**
     * Height of the highest point of the text block above the first baseline origin. Each line is
     * rotated about its own origin, so the highest point is the highest corner of the line's box
     * (see {@link #calculateLineBox}), which includes glyph ink so bearings and overhangs count
     * after rotation.
     */
    private float calculateTopExtent(
            String[] lines, PDFont font, float fontSize, float rotation, float lineHeight)
            throws IOException {
        double radians = Math.toRadians(rotation);
        double sin = Math.sin(radians);
        double cos = Math.cos(radians);

        double topExtent = -Double.MAX_VALUE;
        for (int i = 0; i < lines.length; i++) {
            double[] box = calculateLineBox(lines[i], font, fontSize);
            double lineTop =
                    Math.max(
                            Math.max(box[0] * sin + box[2] * cos, box[0] * sin + box[3] * cos),
                            Math.max(box[1] * sin + box[2] * cos, box[1] * sin + box[3] * cos));
            topExtent = Math.max(topExtent, lineTop - i * lineHeight);
        }
        return (float) topExtent;
    }

    /**
     * Leftmost and rightmost horizontal offsets {min, max} of the rotated text block from the first
     * baseline origin. A rotated point (x, y) lies at x * cos - y * sin; the vertical line offset
     * does not change it because lines are stacked in page space.
     */
    private double[] calculateHorizontalExtent(
            String[] lines, PDFont font, float fontSize, float rotation) throws IOException {
        double radians = Math.toRadians(rotation);
        double sin = Math.sin(radians);
        double cos = Math.cos(radians);

        double min = Double.MAX_VALUE;
        double max = -Double.MAX_VALUE;
        for (String line : lines) {
            double[] box = calculateLineBox(line, font, fontSize);
            for (double x : new double[] {box[0], box[1]}) {
                for (double y : new double[] {box[2], box[3]}) {
                    double rotatedX = x * cos - y * sin;
                    min = Math.min(min, rotatedX);
                    max = Math.max(max, rotatedX);
                }
            }
        }
        return new double[] {min, max};
    }

    /**
     * Box {minX, maxX, minY, maxY} of a line in points relative to its origin: the advance width
     * and font ascent/descent, widened to the glyph ink.
     */
    private double[] calculateLineBox(String line, PDFont font, float fontSize) throws IOException {
        double ascent = font.getFontDescriptor().getAscent() / 1000.0 * fontSize;
        double descent = font.getFontDescriptor().getDescent() / 1000.0 * fontSize;
        double[] ink = calculateLineInkBounds(line, font, fontSize);
        return new double[] {
            Math.min(0, ink[0]),
            Math.max(calculateTextWidth(line, font, fontSize), ink[1]),
            Math.min(descent, ink[2]),
            Math.max(ascent, ink[3])
        };
    }

    /**
     * Glyph ink bounds {minX, maxX, minY, maxY} of a line in points, relative to the line origin.
     * Normalized glyph paths include side bearings and overhangs that advance widths alone do not
     * capture. Non-vector fonts and lines without ink return zeros, so the caller's advance-width
     * and ascent/descent box is used.
     */
    private double[] calculateLineInkBounds(String line, PDFont font, float fontSize)
            throws IOException {
        if (!(font instanceof PDVectorFont vectorFont)) {
            return new double[] {0, 0, 0, 0};
        }

        double scale = fontSize / 1000.0;
        double minX = Double.MAX_VALUE;
        double maxX = -Double.MAX_VALUE;
        double minY = Double.MAX_VALUE;
        double maxY = -Double.MAX_VALUE;
        double penX = 0;
        byte[] encodedText = font.encode(line);
        try (ByteArrayInputStream input = new ByteArrayInputStream(encodedText)) {
            while (input.available() > 0) {
                int code = font.readCode(input);
                var glyphBounds = vectorFont.getNormalizedPath(code).getBounds2D();
                if (!glyphBounds.isEmpty()) {
                    minX = Math.min(minX, penX + glyphBounds.getMinX() * scale);
                    maxX = Math.max(maxX, penX + glyphBounds.getMaxX() * scale);
                    minY = Math.min(minY, glyphBounds.getMinY() * scale);
                    maxY = Math.max(maxY, glyphBounds.getMaxY() * scale);
                }
                penX += font.getWidth(code) * scale;
            }
        }
        return minX > maxX ? new double[] {0, 0, 0, 0} : new double[] {minX, maxX, minY, maxY};
    }

    private float calculateTextWidth(String text, PDFont font, float fontSize) throws IOException {
        return font.getStringWidth(text) / 1000 * fontSize;
    }
}
