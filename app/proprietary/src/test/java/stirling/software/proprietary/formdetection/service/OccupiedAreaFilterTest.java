package stirling.software.proprietary.formdetection.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.util.List;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationFreeText;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget;
import org.apache.pdfbox.util.Matrix;
import org.junit.jupiter.api.Test;

import stirling.software.proprietary.formdetection.model.DetectedField;

class OccupiedAreaFilterTest {

    private static DetectedField field(String type, double x, double y, double w, double h) {
        return new DetectedField(type, 0, new DetectedField.RectPt(x, y, w, h), 0.9);
    }

    private static PDDocument docWithText(PDRectangle mediaBox, String text, float x, float y)
            throws IOException {
        PDDocument doc = new PDDocument();
        PDPage page = new PDPage(mediaBox);
        doc.addPage(page);
        try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
            cs.beginText();
            cs.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
            cs.newLineAtOffset(x, y);
            cs.showText(text);
            cs.endText();
        }
        return doc;
    }

    @Test
    void dropsADetectionThatCoversAnExistingWidget() throws IOException {
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage(PDRectangle.LETTER);
            doc.addPage(page);
            PDAnnotationWidget widget = new PDAnnotationWidget();
            widget.setRectangle(new PDRectangle(100, 600, 200, 20));
            page.getAnnotations().add(widget);

            DetectedField onWidget = field("text", 102, 601, 196, 18);
            DetectedField checkboxOnWidget = field("checkbox", 100, 600, 15, 15);
            DetectedField elsewhere = field("text", 100, 400, 200, 20);

            OccupiedAreaFilter.Result result =
                    OccupiedAreaFilter.filter(doc, List.of(onWidget, checkboxOnWidget, elsewhere));

            assertEquals(new OccupiedAreaFilter.Result(List.of(elsewhere), 2, 0), result);
        }
    }

    @Test
    void dropsADetectionUnderTextTypedAsAFreeTextAnnotation() throws IOException {
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage(PDRectangle.LETTER);
            doc.addPage(page);
            PDAnnotationFreeText typed = new PDAnnotationFreeText();
            typed.setRectangle(new PDRectangle(104, 602, 90, 16));
            page.getAnnotations().add(typed);

            DetectedField overTyped = field("text", 100, 600, 200, 20);
            DetectedField empty = field("text", 100, 400, 200, 20);

            assertEquals(
                    new OccupiedAreaFilter.Result(List.of(empty), 1, 0),
                    OccupiedAreaFilter.filter(doc, List.of(overTyped, empty)));
        }
    }

    @Test
    void dropsATextDetectionOverAValueAlreadyDrawnOnThePage() throws IOException {
        try (PDDocument doc = docWithText(PDRectangle.LETTER, "dfadf", 105, 605)) {
            DetectedField overValue = field("text", 100, 598, 200, 22);
            DetectedField empty = field("text", 100, 400, 200, 22);

            assertEquals(
                    List.of(empty),
                    OccupiedAreaFilter.filter(doc, List.of(overValue, empty)).kept());
        }
    }

    @Test
    void keepsATextDetectionOverABlankFillInLine() throws IOException {
        try (PDDocument doc = docWithText(PDRectangle.LETTER, "____________", 105, 605)) {
            DetectedField overLine = field("text", 100, 598, 200, 22);

            assertEquals(
                    List.of(overLine), OccupiedAreaFilter.filter(doc, List.of(overLine)).kept());
        }
    }

    @Test
    void keepsACheckboxDetectionOverAPrintedBoxGlyph() throws IOException {
        try (PDDocument doc = docWithText(PDRectangle.LETTER, "o", 102, 602)) {
            DetectedField checkbox = field("checkbox", 100, 600, 12, 12);

            assertEquals(
                    List.of(checkbox), OccupiedAreaFilter.filter(doc, List.of(checkbox)).kept());
        }
    }

    @Test
    void matchesGlyphsOnAPageWhoseCropBoxIsOffset() throws IOException {
        try (PDDocument doc = docWithText(new PDRectangle(612, 792), "150", 305, 505)) {
            doc.getPage(0).setCropBox(new PDRectangle(200, 300, 400, 400));
            DetectedField overValue = field("text", 300, 498, 100, 22);
            DetectedField empty = field("text", 300, 600, 100, 22);

            assertEquals(
                    List.of(empty),
                    OccupiedAreaFilter.filter(doc, List.of(overValue, empty)).kept());
        }
    }

    @Test
    void placesScaledDownTextByItsRenderedSize() throws IOException {
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage(PDRectangle.LETTER);
            doc.addPage(page);
            try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
                cs.transform(Matrix.getScaleInstance(0.25f, 0.25f));
                cs.beginText();
                cs.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 48);
                cs.newLineAtOffset(420, 2420);
                cs.showText("dfadf");
                cs.endText();
            }
            DetectedField emptyAbove = field("text", 100, 618, 200, 12);
            DetectedField overValue = field("text", 100, 602, 200, 12);

            assertEquals(
                    List.of(emptyAbove),
                    OccupiedAreaFilter.filter(doc, List.of(emptyAbove, overValue)).kept());
        }
    }

    @Test
    void measuresTheAdvanceAlongTheTextOnARotatedPage() throws IOException {
        try (PDDocument doc = docWithText(PDRectangle.LETTER, "I", 105, 605)) {
            doc.getPage(0).setRotation(90);
            DetectedField overGlyph = field("text", 106, 604, 10, 12);

            assertEquals(List.of(), OccupiedAreaFilter.filter(doc, List.of(overGlyph)).kept());
        }
    }

    @Test
    void addsNothingOnAPageWhoseAnnotationsCannotBeReadButKeepsOtherPages() throws IOException {
        PDPage unreadable = mock(PDPage.class);
        doThrow(new IOException("broken /Annots")).when(unreadable).getAnnotations();
        PDDocument doc = mock(PDDocument.class);
        when(doc.getNumberOfPages()).thenReturn(2);
        when(doc.getPage(0)).thenReturn(unreadable);
        when(doc.getPage(1)).thenReturn(new PDPage(PDRectangle.LETTER));

        DetectedField onUnreadablePage = field("checkbox", 100, 600, 15, 15);
        DetectedField onReadablePage =
                new DetectedField("checkbox", 1, new DetectedField.RectPt(100, 600, 15, 15), 0.9);

        OccupiedAreaFilter.Result result =
                OccupiedAreaFilter.filter(doc, List.of(onUnreadablePage, onReadablePage));

        assertEquals(new OccupiedAreaFilter.Result(List.of(onReadablePage), 0, 1), result);
    }
}
