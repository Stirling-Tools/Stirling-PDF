package stirling.software.SPDF.controller.api;

import java.awt.geom.AffineTransform;
import java.io.IOException;

import org.apache.pdfbox.multipdf.LayerUtility;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.graphics.form.PDFormXObject;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.GeneralApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.api.PDFFile;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;

@GeneralApi
@RequiredArgsConstructor
public class ToSinglePageController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/pdf-to-single-page",
            resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Convert a multi-page PDF into a single long page PDF",
            description =
                    "This endpoint converts a multi-page PDF document into a single paged PDF"
                            + " document. The width of the single page will be same as the input's width, but"
                            + " the height will be the sum of all the pages' heights.")
    public ResponseEntity<Resource> pdfToSinglePage(@ModelAttribute PDFFile request)
            throws IOException {

        // Load the source document
        try (PDDocument sourceDocument = pdfDocumentFactory.load(request)) {
            // Calculate total height and max width
            float totalHeight = 0;
            float maxWidth = 0;
            for (PDPage page : sourceDocument.getPages()) {
                totalHeight += displayedHeight(page);
                maxWidth = Math.max(maxWidth, displayedWidth(page));
            }

            // Create new document and page with calculated dimensions
            try (PDDocument newDocument =
                    pdfDocumentFactory.createNewDocumentBasedOnOldDocument(sourceDocument)) {
                PDPage newPage = new PDPage(new PDRectangle(maxWidth, totalHeight));
                newDocument.addPage(newPage);

                LayerUtility layerUtility = new LayerUtility(newDocument);
                float yOffset = totalHeight;

                // For each page, copy its content to the new page at the correct offset
                try {
                    layerUtility.wrapInSaveRestore(newPage);
                } catch (NullPointerException e) {
                }

                int pageIndex = 0;
                for (PDPage page : sourceDocument.getPages()) {
                    float pageHeight = displayedHeight(page);
                    PDFormXObject form = layerUtility.importPageAsForm(sourceDocument, pageIndex);
                    if (form != null) {
                        // importPageAsForm's own matrix squashes a rotated page (its non-uniform
                        // scale), so the page is placed here instead, from its own space.
                        form.setMatrix(new AffineTransform());
                        AffineTransform af = placement(page, yOffset - pageHeight);
                        String defaultLayerName = "Layer" + pageIndex;
                        layerUtility.appendFormAsLayer(newPage, form, af, defaultLayerName);
                    }
                    yOffset -= pageHeight;
                    pageIndex++;
                }

                return WebResponseUtils.pdfDocToWebResponse(
                        newDocument,
                        GeneralUtils.generateFilename(
                                request.getFileInput().getOriginalFilename(), ".pdf"),
                        tempFileManager);
            }
        }
    }

    /**
     * The size of a page as a viewer shows it: its CropBox, with the sides exchanged where the
     * page's /Rotate turns it on its side.
     */
    private static float displayedWidth(PDPage page) {
        PDRectangle box = page.getCropBox();
        return quarterTurns(page) % 2 == 0 ? box.getWidth() : box.getHeight();
    }

    private static float displayedHeight(PDPage page) {
        PDRectangle box = page.getCropBox();
        return quarterTurns(page) % 2 == 0 ? box.getHeight() : box.getWidth();
    }

    /**
     * Where a page's visible box goes in its slot, turned as a viewer turns it: the CropBox moved
     * to the slot's lower left, then rotated by the page's /Rotate about the corner the turned box
     * leaves there.
     */
    private static AffineTransform placement(PDPage page, float slotBottom) {
        PDRectangle box = page.getCropBox();
        int turns = quarterTurns(page);
        float width = box.getWidth(), height = box.getHeight();
        float left = turns == 2 ? width : turns == 3 ? height : 0;
        float bottom = turns == 1 ? width : turns == 2 ? height : 0;
        AffineTransform af = new AffineTransform();
        af.translate(left, slotBottom + bottom);
        af.rotate(-Math.toRadians(90 * turns));
        af.translate(-box.getLowerLeftX(), -box.getLowerLeftY());
        return af;
    }

    private static int quarterTurns(PDPage page) {
        int rotation = page.getRotation() % 360;
        return (rotation < 0 ? rotation + 360 : rotation) / 90;
    }
}
