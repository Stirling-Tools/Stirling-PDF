package stirling.software.SPDF.controller.api.misc;

import java.awt.Color;
import java.io.IOException;
import java.io.InputStream;
import java.util.List;
import java.util.Locale;

import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSInteger;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.documentinterchange.logicalstructure.PDMarkInfo;
import org.apache.pdfbox.pdmodel.documentinterchange.logicalstructure.PDStructureElement;
import org.apache.pdfbox.pdmodel.documentinterchange.logicalstructure.PDStructureTreeRoot;
import org.apache.pdfbox.pdmodel.documentinterchange.markedcontent.PDPropertyList;
import org.apache.pdfbox.pdmodel.documentinterchange.taggedpdf.StandardStructureTypes;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDType0Font;
import org.apache.pdfbox.util.Matrix;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

import io.github.pixee.security.Filenames;
import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.api.misc.AddPageNumbersRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.MiscApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;

@MiscApi
@RequiredArgsConstructor
public class PageNumbersController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    @AutoJobPostMapping(
            value = "/add-page-numbers",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Add page numbers to a PDF document",
            description = "This operation takes an input PDF file and adds page numbers to it.")
    public ResponseEntity<Resource> addPageNumbers(@ModelAttribute AddPageNumbersRequest request)
            throws IOException {

        MultipartFile file = request.getFileInput();
        String customMargin = request.getCustomMargin();
        int position = request.getPosition();
        int pageNumber = request.getStartingNumber();
        String pagesToNumber = request.getPagesToNumber();
        String customText = request.getCustomText();
        int zeroPad = request.getZeroPad();
        float fontSize = request.getFontSize();
        String fontType = request.getFontType();
        String fontColor = request.getFontColor();
        // compute padded number string where requested
        String formatN;
        if (zeroPad > 0) {
            formatN = String.format("%%0%dd", Math.max(0, zeroPad));
        } else {
            formatN = "%d";
        }

        Color color = Color.BLACK;
        if (fontColor != null && !fontColor.trim().isEmpty()) {
            try {
                color = Color.decode(fontColor);
            } catch (NumberFormatException e) {
                color = Color.BLACK;
            }
        }

        try (PDDocument document = pdfDocumentFactory.load(file)) {
            float marginFactor =
                    switch (customMargin == null ? "" : customMargin.toLowerCase(Locale.ROOT)) {
                        case "small" -> 0.02f;
                        case "large" -> 0.05f;
                        case "x-large" -> 0.075f;
                        case "medium" -> 0.035f;
                        default -> 0.035f;
                    };

            if (pagesToNumber == null || pagesToNumber.isEmpty()) {
                pagesToNumber = "all";
            }
            if (customText == null || customText.isEmpty()) {
                customText = "{n}";
            }

            GeneralUtils.requireValidPageSelection(pagesToNumber, document.getNumberOfPages());
            List<Integer> pagesToNumberList =
                    GeneralUtils.parsePageList(
                            pagesToNumber.split(","), document.getNumberOfPages());

            // Clamp position to 1..9 (1 = top-left, 9 = bottom-right)
            int pos = Math.max(1, Math.min(9, position));
            // Loaded once so the saved file carries a single subset, not one per page
            PDFont currentFont = loadFont(document, fontType);
            PDPropertyList artifactProps = paginationArtifact(((pos - 1) / 3) + 1);
            // Labels with words (Bates etc.) carry meaning, so tagged docs get them as content
            boolean numberOnly =
                    !customText.replace("{n}", "").replace("{total}", "").matches("(?s).*\\p{L}.*");
            PDStructureElement docElement = numberOnly ? null : documentElement(document);

            for (int i : pagesToNumberList) {
                PDPage page = document.getPage(i);
                PDRectangle cropBox = page.getCropBox();
                int rotation = page.getRotation();
                // The page as a reader sees it. The anchors below are laid out on it, then mapped
                // back to the page's own unrotated space, where the content stream draws.
                PDRectangle pageSize =
                        rotation == 90 || rotation == 270
                                ? new PDRectangle(cropBox.getHeight(), cropBox.getWidth())
                                : new PDRectangle(cropBox.getWidth(), cropBox.getHeight());

                String nFormatted = String.format(formatN, pageNumber);
                String text =
                        customText
                                .replace("{n}", nFormatted)
                                .replace("{total}", String.valueOf(document.getNumberOfPages()))
                                .replace(
                                        "{filename}",
                                        GeneralUtils.removeExtension(
                                                Filenames.toSimpleFileName(
                                                        file.getOriginalFilename())));

                // Text dimensions and font metrics
                float textWidth = currentFont.getStringWidth(text) / 1000f * fontSize;
                float ascent = currentFont.getFontDescriptor().getAscent() / 1000f * fontSize;
                float descent = currentFont.getFontDescriptor().getDescent() / 1000f * fontSize;

                // Derive column/row in range 1..3 (1 = left/top, 2 = center/middle, 3 =
                // right/bottom)
                int col = ((pos - 1) % 3) + 1; // 1 = left, 2 = center, 3 = right
                int row = ((pos - 1) / 3) + 1; // 1 = top, 2 = middle, 3 = bottom

                // Anchor coordinates with margin
                float leftX = pageSize.getLowerLeftX() + marginFactor * pageSize.getWidth();
                float midX = pageSize.getLowerLeftX() + pageSize.getWidth() / 2f;
                float rightX = pageSize.getUpperRightX() - marginFactor * pageSize.getWidth();

                float botY = pageSize.getLowerLeftY() + marginFactor * pageSize.getHeight();
                float midY = pageSize.getLowerLeftY() + pageSize.getHeight() / 2f;
                float topY = pageSize.getUpperRightY() - marginFactor * pageSize.getHeight();

                // Horizontal alignment: left = anchor, center = centered, right = right-aligned
                float x =
                        switch (col) {
                            case 1 -> leftX;
                            case 2 -> midX - textWidth / 2f;
                            default -> rightX - textWidth;
                        };

                // Vertical alignment (baseline!):
                // top    = align text top at topY,
                // middle = optical middle using ascent/descent,
                // bottom = baseline at botY
                float y =
                        switch (row) {
                            case 1 -> topY - ascent;
                            case 2 -> midY - (ascent + descent) / 2f;
                            default -> botY;
                        };

                float originX =
                        switch (rotation) {
                            case 90 -> cropBox.getUpperRightX() - y;
                            case 180 -> cropBox.getUpperRightX() - x;
                            case 270 -> cropBox.getLowerLeftX() + y;
                            default -> cropBox.getLowerLeftX() + x;
                        };
                float originY =
                        switch (rotation) {
                            case 90 -> cropBox.getLowerLeftY() + x;
                            case 180 -> cropBox.getUpperRightY() - y;
                            case 270 -> cropBox.getUpperRightY() - x;
                            default -> cropBox.getLowerLeftY() + y;
                        };

                try (PDPageContentStream contentStream =
                        new PDPageContentStream(
                                document,
                                page,
                                PDPageContentStream.AppendMode.APPEND,
                                true,
                                true)) {
                    PDPropertyList contentProps =
                            docElement == null ? null : tagAsContent(document, docElement, page);
                    // Untagged docs leave text labels unmarked so a later tagging pass keeps them
                    boolean marked = contentProps != null || numberOnly || docElement != null;
                    if (contentProps != null) {
                        contentStream.beginMarkedContent(COSName.P, contentProps);
                    } else if (marked) {
                        // Pagination artifact keeps PDF/UA happy and screen readers skip it
                        contentStream.beginMarkedContent(COSName.ARTIFACT, artifactProps);
                    }
                    contentStream.beginText();
                    contentStream.setFont(currentFont, fontSize);
                    contentStream.setNonStrokingColor(color);
                    // /Rotate turns the page clockwise for display, so the text is turned the
                    // same angle the other way to read upright.
                    contentStream.setTextMatrix(
                            Matrix.getRotateInstance(Math.toRadians(rotation), originX, originY));
                    contentStream.showText(text);
                    contentStream.endText();
                    if (marked) {
                        contentStream.endMarkedContent();
                    }
                }

                pageNumber++;
            }

            TempFile tempOut = tempFileManager.createManagedTempFile(".pdf");
            try {
                document.save(tempOut.getFile());
            } catch (IOException e) {
                tempOut.close();
                throw e;
            }

            return WebResponseUtils.pdfFileToWebResponse(
                    tempOut, GeneralUtils.generateFilename(file.getOriginalFilename(), ".pdf"));
        }
    }

    // Liberation faces are metric-compatible with Helvetica/Times/Courier; load() subsets
    private static PDFont loadFont(PDDocument document, String fontType) throws IOException {
        String path =
                switch (fontType == null ? "" : fontType.toLowerCase(Locale.ROOT)) {
                    case "courier" -> "static/fonts/LiberationMono-Regular.ttf";
                    case "times" -> "static/fonts/LiberationSerif-Regular.ttf";
                    default -> "static/fonts/LiberationSans-Regular.ttf";
                };
        try (InputStream is = new ClassPathResource(path).getInputStream()) {
            return PDType0Font.load(document, is);
        }
    }

    // Top-level element of a tagged doc, or null when the doc is untagged
    private static PDStructureElement documentElement(PDDocument document) {
        PDMarkInfo markInfo = document.getDocumentCatalog().getMarkInfo();
        PDStructureTreeRoot root = document.getDocumentCatalog().getStructureTreeRoot();
        if (markInfo == null || !markInfo.isMarked() || root == null) {
            return null;
        }
        return root.getKids().stream()
                .filter(PDStructureElement.class::isInstance)
                .map(PDStructureElement.class::cast)
                .findFirst()
                .orElse(null);
    }

    // Adds a P element for the label; null when the parent tree is nested (artifact fallback)
    private static PDPropertyList tagAsContent(
            PDDocument document, PDStructureElement docElement, PDPage page) {
        PDStructureTreeRoot root = document.getDocumentCatalog().getStructureTreeRoot();
        COSDictionary tree = root.getCOSObject().getCOSDictionary(COSName.PARENT_TREE);
        COSArray nums = tree == null ? null : tree.getCOSArray(COSName.NUMS);
        if (nums == null || tree.containsKey(COSName.KIDS)) {
            return null;
        }
        COSArray mcidParents = null;
        int key = page.getStructParents();
        for (int i = 0; key >= 0 && i + 1 < nums.size(); i += 2) {
            if (nums.getInt(i) == key && nums.getObject(i + 1) instanceof COSArray parents) {
                mcidParents = parents;
            }
        }
        if (mcidParents == null) {
            key = 0;
            for (int i = 0; i + 1 < nums.size(); i += 2) {
                key = Math.max(key, nums.getInt(i) + 1);
            }
            key = Math.max(key, root.getParentTreeNextKey());
            mcidParents = new COSArray();
            nums.add(COSInteger.get(key));
            nums.add(mcidParents);
            page.setStructParents(key);
            root.setParentTreeNextKey(key + 1);
        }
        int mcid = mcidParents.size();
        PDStructureElement label = new PDStructureElement(StandardStructureTypes.P, docElement);
        label.setPage(page);
        label.getCOSObject().setInt(COSName.K, mcid);
        docElement.appendKid(label);
        mcidParents.add(label);
        COSDictionary props = new COSDictionary();
        props.setInt(COSName.MCID, mcid);
        return PDPropertyList.create(props);
    }

    private static PDPropertyList paginationArtifact(int row) {
        COSDictionary props = new COSDictionary();
        props.setName(COSName.TYPE, "Pagination");
        if (row != 2) {
            props.setName(COSName.SUBTYPE, row == 1 ? "Header" : "Footer");
        }
        return PDPropertyList.create(props);
    }
}
