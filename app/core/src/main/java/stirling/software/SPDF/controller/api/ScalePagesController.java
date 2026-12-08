package stirling.software.SPDF.controller.api;

import java.awt.geom.Rectangle2D;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;

import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.multipdf.LayerUtility;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.documentinterchange.markedcontent.PDPropertyList;
import org.apache.pdfbox.pdmodel.graphics.form.PDFormXObject;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationRubberStamp;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAppearanceStream;
import org.apache.pdfbox.util.Matrix;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.model.api.general.ScalePagesRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.Resource;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/general")
@Tag(
        name = "General",
        description =
                """
                Page-level PDF editing: split, merge, rotate, crop, rearrange, and scale pages.
                These endpoints handle most daily "I opened a PDF editor just to…" type tasks.

                Typical uses:
                • Split a large PDF into smaller files (by pages, chapters, or size)
                • Merge several PDFs into one report or pack
                • Rotate or reorder pages before sending or archiving
                • Turn a multi-page document into one long scrolling page
                """)
@Slf4j
@RequiredArgsConstructor
public class ScalePagesController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    private static final float POINTS_PER_INCH = 72f;
    // ISO 32000-1 Annex C page size limits; the frontend validator mirrors them.
    private static final float MIN_CUSTOM_SIDE_POINTS = 3f;
    private static final float MAX_CUSTOM_SIDE_POINTS = 200 * POINTS_PER_INCH;

    private static boolean keepsPageSize(String targetPDRectangle) {
        return targetPDRectangle == null
                || targetPDRectangle.isBlank()
                || "KEEP".equals(targetPDRectangle);
    }

    /** The page's own size, at the origin like the named sizes so the content lands centred. */
    private static PDRectangle ownSize(PDRectangle mediaBox) {
        if (mediaBox == null) {
            throw ExceptionUtils.createInvalidPageSizeException("KEEP");
        }
        return new PDRectangle(mediaBox.getWidth(), mediaBox.getHeight());
    }

    private static PDRectangle getTargetSize(ScalePagesRequest request) {
        String targetPDRectangle = request.getPageSize();
        if ("CUSTOM".equals(targetPDRectangle)) {
            // Explicit dimensions define orientation, so the orientation parameter is ignored.
            return getCustomSize(request);
        }
        Map<String, PDRectangle> sizeMap = getSizeMap();
        PDRectangle base = sizeMap.get(targetPDRectangle);
        if (base == null) {
            throw ExceptionUtils.createInvalidPageSizeException(targetPDRectangle);
        }

        if ("LANDSCAPE".equalsIgnoreCase(request.getOrientation())) {
            return new PDRectangle(base.getHeight(), base.getWidth());
        }
        return base;
    }

    private static PDRectangle getCustomSize(ScalePagesRequest request) {
        String unit = request.getCustomUnit();
        float pointsPerUnit =
                switch (unit) {
                    case "mm" -> POINTS_PER_INCH / 25.4f;
                    case "cm" -> POINTS_PER_INCH / 2.54f;
                    case "in" -> POINTS_PER_INCH;
                    case null, default ->
                            throw ExceptionUtils.createInvalidArgumentException(
                                    "customUnit", String.valueOf(unit));
                };
        return new PDRectangle(
                toCustomSidePoints("customWidth", request.getCustomWidth(), pointsPerUnit),
                toCustomSidePoints("customHeight", request.getCustomHeight(), pointsPerUnit));
    }

    private static float toCustomSidePoints(String name, Float value, float pointsPerUnit) {
        if (value == null) {
            throw ExceptionUtils.createInvalidArgumentException(
                    name, "required when pageSize is CUSTOM");
        }
        float points = value * pointsPerUnit;
        // False for NaN, so NaN is rejected too.
        boolean withinAllowedRange =
                points >= MIN_CUSTOM_SIDE_POINTS && points <= MAX_CUSTOM_SIDE_POINTS;
        if (!withinAllowedRange) {
            throw ExceptionUtils.createInvalidArgumentException(
                    name, value + " (must be between 3 points and 200 inches)");
        }
        return points;
    }

    private static Map<String, PDRectangle> getSizeMap() {
        Map<String, PDRectangle> sizeMap = new HashMap<>();
        sizeMap.put("A0", PDRectangle.A0);
        sizeMap.put("A1", PDRectangle.A1);
        sizeMap.put("A2", PDRectangle.A2);
        sizeMap.put("A3", PDRectangle.A3);
        sizeMap.put("A4", PDRectangle.A4);
        sizeMap.put("A5", PDRectangle.A5);
        sizeMap.put("A6", PDRectangle.A6);
        sizeMap.put("LETTER", PDRectangle.LETTER);
        sizeMap.put("LEGAL", PDRectangle.LEGAL);
        return sizeMap;
    }

    @POST
    @Path("/scale-pages")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Change the size of a PDF page/document",
            description =
                    "This operation takes an input PDF file and the size to scale the pages to in"
                            + " the output PDF file.")
    public ResponseEntity<Resource> scalePages(@BeanParam ScalePagesRequest request)
            throws IOException {
        MultipartFile file = request.getFileInput();
        float scaleFactor = request.getScaleFactor();

        try (PDDocument sourceDocument = pdfDocumentFactory.load(file);
                PDDocument outputDocument =
                        pdfDocumentFactory.createNewDocumentBasedOnOldDocument(sourceDocument)) {

            boolean keepSize = keepsPageSize(request.getPageSize());
            if (keepSize && sourceDocument.getNumberOfPages() == 0) {
                throw ExceptionUtils.createPdfNoPages();
            }
            PDRectangle fixedSize = keepSize ? null : getTargetSize(request);

            // Create LayerUtility once outside the loop for better performance
            LayerUtility layerUtility = new LayerUtility(outputDocument);

            int totalPages = sourceDocument.getNumberOfPages();
            for (int i = 0; i < totalPages; i++) {
                PDPage sourcePage = sourceDocument.getPage(i);
                flattenStampAppearances(sourceDocument, sourcePage);
                PDRectangle sourceSize = sourcePage.getMediaBox();
                // Per page, so a mixed-size document stays mixed.
                PDRectangle targetSize = keepSize ? ownSize(sourceSize) : fixedSize;

                float scaleWidth = targetSize.getWidth() / sourceSize.getWidth();
                float scaleHeight = targetSize.getHeight() / sourceSize.getHeight();
                float scale = Math.min(scaleWidth, scaleHeight) * scaleFactor;

                PDPage newPage = new PDPage(targetSize);
                outputDocument.addPage(newPage);

                try (PDPageContentStream contentStream =
                        new PDPageContentStream(
                                outputDocument,
                                newPage,
                                PDPageContentStream.AppendMode.APPEND,
                                true,
                                true)) {

                    float x = (targetSize.getWidth() - sourceSize.getWidth() * scale) / 2;
                    float y = (targetSize.getHeight() - sourceSize.getHeight() * scale) / 2;

                    contentStream.saveGraphicsState();
                    contentStream.transform(Matrix.getTranslateInstance(x, y));
                    contentStream.transform(Matrix.getScaleInstance(scale, scale));

                    PDFormXObject form = layerUtility.importPageAsForm(sourceDocument, i);
                    contentStream.drawForm(form);

                    contentStream.restoreGraphicsState();
                }
            }

            return WebResponseUtils.pdfDocToWebResponse(
                    outputDocument,
                    GeneralUtils.generateFilename(file.getOriginalFilename(), ".pdf"),
                    tempFileManager);
        }
    }

    private static void flattenStampAppearances(PDDocument document, PDPage page)
            throws IOException {
        var stamps =
                page.getAnnotations().stream()
                        .filter(annotation -> annotation instanceof PDAnnotationRubberStamp)
                        .filter(annotation -> !annotation.isHidden() && !annotation.isNoView())
                        .toList();
        if (stamps.isEmpty()) return;

        // Sign saves locked stamp annotations, which importPageAsForm omits.
        // Embed their appearance before import so the same crop/rotation/scale applies to both.
        try (PDPageContentStream content =
                new PDPageContentStream(
                        document, page, PDPageContentStream.AppendMode.APPEND, true, true)) {
            for (var stamp : stamps) {
                PDAppearanceStream appearance = stamp.getNormalAppearanceStream();
                PDRectangle rect = stamp.getRectangle();
                if (appearance == null
                        || appearance.getBBox() == null
                        || rect == null
                        || rect.getWidth() <= 0
                        || rect.getHeight() <= 0) {
                    continue;
                }
                Rectangle2D bounds =
                        appearance.getBBox().transform(appearance.getMatrix()).getBounds2D();
                if (bounds.isEmpty()) continue;

                Matrix transform =
                        Matrix.getTranslateInstance(rect.getLowerLeftX(), rect.getLowerLeftY());
                transform.scale(
                        (float) (rect.getWidth() / bounds.getWidth()),
                        (float) (rect.getHeight() / bounds.getHeight()));
                transform.translate((float) -bounds.getX(), (float) -bounds.getY());
                PDPropertyList optionalContent = stamp.getOptionalContent();
                if (optionalContent != null) {
                    content.beginMarkedContent(COSName.OC, optionalContent);
                }
                content.saveGraphicsState();
                content.transform(transform);
                content.drawForm(appearance);
                content.restoreGraphicsState();
                if (optionalContent != null) {
                    content.endMarkedContent();
                }
            }
        }
    }
}
