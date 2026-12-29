package stirling.software.SPDF.controller.api.security;

import java.awt.*;
import java.awt.image.BufferedImage;
import java.beans.PropertyEditorSupport;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

import javax.imageio.ImageIO;

import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSStream;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDType0Font;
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

import io.swagger.v3.oas.annotations.Operation;

import jakarta.validation.Valid;

import lombok.RequiredArgsConstructor;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.api.security.AddWatermarkRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.SecurityApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.CloseableScope;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.PdfUtils;
import stirling.software.common.util.RegexPatternUtils;
import stirling.software.common.util.WebResponseUtils;

@SecurityApi
@RequiredArgsConstructor
public class WatermarkController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;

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
            value = "/add-watermark",
            resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Add watermark to a PDF file",
            description =
                    "This endpoint adds a watermark to a given PDF file. Users can specify the"
                            + " watermark type (text or image), rotation, opacity, width spacer, and height"
                            + " spacer.")
    public ResponseEntity<Resource> addWatermark(@Valid @ModelAttribute AddWatermarkRequest request)
            throws IOException, Exception {
        MultipartFile pdfFile = request.getFileInput();
        String pdfFileName = pdfFile.getOriginalFilename();
        if (pdfFileName != null && (pdfFileName.contains("..") || pdfFileName.startsWith("/"))) {
            throw new SecurityException("Invalid file path in pdfFile");
        }
        String watermarkText = request.getWatermarkText();
        MultipartFile watermarkImage = request.getWatermarkImage();
        String watermarkType = resolveWatermarkType(request.getWatermarkType(), watermarkImage);
        if ("text".equalsIgnoreCase(watermarkType)
                && (watermarkText == null || watermarkText.isBlank())) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.watermark.text.required",
                    "watermarkText must be provided when watermarkType is 'text'");
        }
        if ("image".equalsIgnoreCase(watermarkType)
                && (watermarkImage == null || watermarkImage.isEmpty())) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.watermark.image.required",
                    "watermarkImage must be provided when watermarkType is 'image'");
        }
        if (watermarkImage != null) {
            String watermarkImageFileName = watermarkImage.getOriginalFilename();
            if (watermarkImageFileName != null
                    && (watermarkImageFileName.contains("..")
                            || watermarkImageFileName.startsWith("/"))) {
                throw new SecurityException("Invalid file path in watermarkImage");
            }
        }
        String alphabet = request.getAlphabet();
        float fontSize = request.getFontSize();
        float rotation = request.getRotation();
        float opacity = request.getOpacity();
        int widthSpacer = request.getWidthSpacer();
        int heightSpacer = request.getHeightSpacer();
        String customColor = request.getCustomColor();
        boolean convertPdfToImage = Boolean.TRUE.equals(request.getConvertPDFToImage());

        try (CloseableScope scope = new CloseableScope()) {
            PDDocument document = scope.own(pdfDocumentFactory.load(pdfFile));
            boolean isText = "text".equalsIgnoreCase(watermarkType);
            boolean isImage = "image".equalsIgnoreCase(watermarkType);

            PDFont font = isText ? loadWatermarkFont(document, alphabet) : null;
            PDImageXObject watermarkXObject =
                    isImage ? loadWatermarkImage(document, watermarkImage) : null;
            PDExtendedGraphicsState graphicsState = new PDExtendedGraphicsState();
            graphicsState.setNonStrokingAlphaConstant(opacity);

            Color textColor = isText ? parseColor(customColor) : null;
            String[] textLines =
                    isText
                            ? RegexPatternUtils.getInstance()
                                    .getEscapedNewlinePattern()
                                    .split(watermarkText)
                            : null;
            float textMaxLineWidth = 0;
            if (isText) {
                for (String line : textLines) {
                    textMaxLineWidth = Math.max(textMaxLineWidth, font.getStringWidth(line));
                }
            }

            // Reuse one generated watermark content stream per unique page size so multi-page PDFs
            // don't re-tile and re-deflate identical watermark operators on every page.
            Map<PageSizeKey, CachedWatermark> watermarkCache = new HashMap<>();

            for (PDPage page : document.getPages()) {
                PageSizeKey sizeKey =
                        new PageSizeKey(
                                page.getMediaBox().getWidth(), page.getMediaBox().getHeight());
                CachedWatermark cached = watermarkCache.get(sizeKey);
                if (cached != null
                        && attachCachedWatermark(
                                page, cached, font, watermarkXObject, graphicsState)) {
                    continue;
                }

                // First page of this size (or resource name collision): generate via PDFBox.
                PDResources res = page.getResources();
                if (res == null) {
                    res = new PDResources();
                    page.setResources(res);
                }
                int streamsBefore = countContentStreams(page);
                try (PDPageContentStream contentStream =
                        new PDPageContentStream(
                                document,
                                page,
                                PDPageContentStream.AppendMode.APPEND,
                                true,
                                true)) {
                    contentStream.setGraphicsStateParameters(graphicsState);

                    if (isText) {
                        addTextWatermark(
                                contentStream,
                                textLines,
                                textMaxLineWidth,
                                page,
                                rotation,
                                widthSpacer,
                                heightSpacer,
                                fontSize,
                                font,
                                textColor);
                    } else if (isImage) {
                        addImageWatermark(
                                contentStream,
                                watermarkXObject,
                                page,
                                rotation,
                                widthSpacer,
                                heightSpacer,
                                fontSize);
                    }
                }
                if (cached == null && (isText || isImage)) {
                    CachedWatermark captured =
                            captureWatermarkStream(
                                    page, streamsBefore, font, watermarkXObject, graphicsState);
                    if (captured != null) {
                        watermarkCache.put(sizeKey, captured);
                    }
                }
            }

            String outputFilename =
                    GeneralUtils.generateFilename(pdfFile.getOriginalFilename(), ".pdf");
            if (convertPdfToImage) {
                try (CloseableScope convertedScope = new CloseableScope()) {
                    PDDocument convertedPdf =
                            convertedScope.own(PdfUtils.convertPdfToPdfImage(document));
                    return convertedScope.transfer(
                            WebResponseUtils.streamingPdfToWebResponse(
                                    convertedPdf, outputFilename));
                }
            }
            return scope.transfer(
                    WebResponseUtils.streamingPdfToWebResponse(document, outputFilename));
        }
    }

    private static String resolveWatermarkType(String watermarkType, MultipartFile image) {
        if (watermarkType == null || watermarkType.isBlank()) {
            return image != null && !image.isEmpty() ? "image" : "text";
        }
        if (!"text".equalsIgnoreCase(watermarkType) && !"image".equalsIgnoreCase(watermarkType)) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.watermark.type.invalid",
                    "Invalid watermarkType ''{0}'': must be ''text'' or ''image''",
                    watermarkType);
        }
        return watermarkType;
    }

    /**
     * Load the watermark font once for the whole document. {@link PDType0Font#load} embeds a font
     * object into {@code document} on every call, so calling this per page holds one full copy of
     * the TTF per page in memory (10 MB each for the CJK faces).
     */
    private PDFont loadWatermarkFont(PDDocument document, String alphabet) throws IOException {
        String resourceDir =
                switch (alphabet) {
                    case "arabic" -> "static/fonts/NotoSansArabic-Regular.ttf";
                    case "japanese" -> "static/fonts/NotoSansJP-Regular.ttf";
                    case "korean" -> "static/fonts/NotoSansKR-Regular.ttf";
                    case "chinese" -> "static/fonts/NotoSansSC-Regular.ttf";
                    case "thai" -> "static/fonts/NotoSansThai-Regular.ttf";
                    default -> "static/fonts/NotoSans-Regular.ttf";
                };

        try (InputStream is = new ClassPathResource(resourceDir).getInputStream()) {
            return PDType0Font.load(document, is);
        }
    }

    private record PageSizeKey(float width, float height) {}

    private record CachedWatermark(
            COSStream prefixSaveStream,
            COSStream watermarkStream,
            COSName gsName,
            COSName fontName,
            COSName imageName) {}

    private static int countContentStreams(PDPage page) {
        COSBase contents = page.getCOSObject().getDictionaryObject(COSName.CONTENTS);
        if (contents == null) {
            return 0;
        }
        if (contents instanceof COSArray array) {
            return array.size();
        }
        return 1;
    }

    private static CachedWatermark captureWatermarkStream(
            PDPage page,
            int streamsBefore,
            PDFont font,
            PDImageXObject image,
            PDExtendedGraphicsState gs) {
        COSBase contents = page.getCOSObject().getDictionaryObject(COSName.CONTENTS);
        COSStream prefixSave = null;
        COSStream wmStream = null;
        if (contents instanceof COSStream single && streamsBefore == 0) {
            wmStream = single;
        } else if (contents instanceof COSArray array) {
            if (array.size() == streamsBefore + 1
                    && array.getObject(array.size() - 1) instanceof COSStream s) {
                wmStream = s;
            } else if (array.size() == streamsBefore + 2
                    && array.getObject(0) instanceof COSStream qStream
                    && array.getObject(array.size() - 1) instanceof COSStream s) {
                // AppendMode.APPEND with resetContext=true prepends a "q" stream and appends
                // "Q\n<watermark>". Reuse both streams verbatim on matching pages.
                prefixSave = qStream;
                wmStream = s;
            }
        }
        if (wmStream == null) {
            return null;
        }
        PDResources resources = page.getResources();
        if (resources == null) {
            return null;
        }
        COSName gsName =
                findResourceName(
                        resources.getCOSObject().getCOSDictionary(COSName.EXT_G_STATE),
                        gs.getCOSObject());
        COSName fontName =
                font == null
                        ? null
                        : findResourceName(
                                resources.getCOSObject().getCOSDictionary(COSName.FONT),
                                font.getCOSObject());
        COSName imageName =
                image == null
                        ? null
                        : findResourceName(
                                resources.getCOSObject().getCOSDictionary(COSName.XOBJECT),
                                image.getCOSObject());
        if (gsName == null
                || (font != null && fontName == null)
                || (image != null && imageName == null)) {
            return null;
        }
        return new CachedWatermark(prefixSave, wmStream, gsName, fontName, imageName);
    }

    private static COSName findResourceName(COSDictionary dict, COSBase target) {
        if (dict == null || target == null) {
            return null;
        }
        for (COSName key : dict.keySet()) {
            if (dict.getDictionaryObject(key) == target) {
                return key;
            }
        }
        return null;
    }

    private static boolean attachCachedWatermark(
            PDPage page,
            CachedWatermark cached,
            PDFont font,
            PDImageXObject image,
            PDExtendedGraphicsState gs) {
        COSBase existing = page.getCOSObject().getDictionaryObject(COSName.CONTENTS);
        boolean hasExisting = existing != null;
        // A watermark captured with a leading "q" stream has a matching "Q" inside watermarkStream,
        // so it must only be attached to pages that have existing content (and vice versa).
        if (hasExisting != (cached.prefixSaveStream() != null)) {
            return false;
        }
        PDResources resources = page.getResources();
        if (resources == null) {
            resources = new PDResources();
            page.setResources(resources);
        }
        var resDict = resources.getCOSObject();
        if (hasDifferentResource(
                resDict.getCOSDictionary(COSName.EXT_G_STATE),
                cached.gsName(),
                gs.getCOSObject())) {
            return false;
        }
        if (font != null
                && hasDifferentResource(
                        resDict.getCOSDictionary(COSName.FONT),
                        cached.fontName(),
                        font.getCOSObject())) {
            return false;
        }
        if (image != null
                && hasDifferentResource(
                        resDict.getCOSDictionary(COSName.XOBJECT),
                        cached.imageName(),
                        image.getCOSObject())) {
            return false;
        }

        if (!hasExisting) {
            page.getCOSObject().setItem(COSName.CONTENTS, cached.watermarkStream());
        } else if (existing instanceof COSArray array) {
            array.add(0, cached.prefixSaveStream());
            array.add(cached.watermarkStream());
        } else {
            COSArray array = new COSArray();
            array.add(cached.prefixSaveStream());
            array.add(existing);
            array.add(cached.watermarkStream());
            page.getCOSObject().setItem(COSName.CONTENTS, array);
        }

        resources.put(cached.gsName(), gs);
        if (font != null) {
            resources.put(cached.fontName(), font);
        }
        if (image != null) {
            resources.put(cached.imageName(), image);
        }
        return true;
    }

    private static boolean hasDifferentResource(
            COSDictionary dict, COSName name, COSBase expected) {
        if (dict == null || name == null) {
            return false;
        }
        COSBase current = dict.getDictionaryObject(name);
        return current != null && current != expected;
    }

    private static Color parseColor(String colorString) {
        try {
            if (!colorString.startsWith("#")) {
                colorString = "#" + colorString;
            }
            return Color.decode(colorString);
        } catch (NumberFormatException e) {
            return Color.LIGHT_GRAY;
        }
    }

    private PDImageXObject loadWatermarkImage(PDDocument document, MultipartFile watermarkImage)
            throws IOException {
        BufferedImage image;
        try (InputStream is = watermarkImage.getInputStream()) {
            image = ImageIO.read(is);
        }
        if (image == null) {
            throw ExceptionUtils.createIllegalArgumentException(
                    ExceptionUtils.ErrorCode.INVALID_ARGUMENT,
                    "watermarkImage",
                    "must be a supported image");
        }
        return LosslessFactory.createFromImage(document, image);
    }

    private void addTextWatermark(
            PDPageContentStream contentStream,
            String[] textLines,
            float maxLineWidth,
            PDPage page,
            float rotation,
            int widthSpacer,
            int heightSpacer,
            float fontSize,
            PDFont font,
            Color redactColor)
            throws IOException {
        contentStream.setFont(font, fontSize);
        contentStream.setNonStrokingColor(redactColor);

        // Set size and location of text watermark
        float watermarkWidth = widthSpacer + maxLineWidth * fontSize / 1000;
        float watermarkHeight = heightSpacer + fontSize * textLines.length;
        float pageWidth = page.getMediaBox().getWidth();
        float pageHeight = page.getMediaBox().getHeight();

        // Calculating the new width and height depending on the angle.
        float radians = (float) Math.toRadians(rotation);
        float newWatermarkWidth =
                (float)
                        (Math.abs(watermarkWidth * Math.cos(radians))
                                + Math.abs(watermarkHeight * Math.sin(radians)));
        float newWatermarkHeight =
                (float)
                        (Math.abs(watermarkWidth * Math.sin(radians))
                                + Math.abs(watermarkHeight * Math.cos(radians)));

        // Calculating the number of rows and columns.

        int watermarkRows = Math.min((int) (pageHeight / newWatermarkHeight + 1), 10_000);
        int watermarkCols = Math.min((int) (pageWidth / newWatermarkWidth + 1), 10_000);

        // Add the text watermark
        for (int i = 0; i <= watermarkRows; i++) {
            for (int j = 0; j <= watermarkCols; j++) {
                contentStream.beginText();
                contentStream.setTextMatrix(
                        Matrix.getRotateInstance(
                                radians, j * newWatermarkWidth, i * newWatermarkHeight));

                for (int k = 0; k < textLines.length; ++k) {
                    contentStream.showText(textLines[k]);
                    contentStream.newLineAtOffset(0, -fontSize);
                }

                contentStream.endText();
            }
        }
    }

    private void addImageWatermark(
            PDPageContentStream contentStream,
            PDImageXObject xobject,
            PDPage page,
            float rotation,
            int widthSpacer,
            int heightSpacer,
            float fontSize)
            throws IOException {
        float aspectRatio = (float) xobject.getWidth() / (float) xobject.getHeight();
        float desiredPhysicalHeight = fontSize;
        float desiredPhysicalWidth = desiredPhysicalHeight * aspectRatio;

        // Calculate the number of rows and columns for watermarks
        float pageWidth = page.getMediaBox().getWidth();
        float pageHeight = page.getMediaBox().getHeight();
        int watermarkRows =
                Math.min(
                        (int)
                                ((pageHeight + heightSpacer)
                                        / (desiredPhysicalHeight + heightSpacer)),
                        10_000);
        int watermarkCols =
                Math.min(
                        (int) ((pageWidth + widthSpacer) / (desiredPhysicalWidth + widthSpacer)),
                        10_000);

        for (int i = 0; i < watermarkRows; i++) {
            for (int j = 0; j < watermarkCols; j++) {
                float x = j * (desiredPhysicalWidth + widthSpacer);
                float y = i * (desiredPhysicalHeight + heightSpacer);

                // Save the graphics state
                contentStream.saveGraphicsState();

                // Create rotation matrix and rotate
                contentStream.transform(
                        Matrix.getTranslateInstance(
                                x + desiredPhysicalWidth / 2, y + desiredPhysicalHeight / 2));
                contentStream.transform(Matrix.getRotateInstance(Math.toRadians(rotation), 0, 0));
                contentStream.transform(
                        Matrix.getTranslateInstance(
                                -desiredPhysicalWidth / 2, -desiredPhysicalHeight / 2));

                // Draw the image and restore the graphics state
                contentStream.drawImage(xobject, 0, 0, desiredPhysicalWidth, desiredPhysicalHeight);
                contentStream.restoreGraphicsState();
            }
        }
    }
}
