package stirling.software.proprietary.formdetection.service;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotation;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationFreeText;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.pdfbox.text.TextPosition;
import org.apache.pdfbox.util.Matrix;
import org.apache.pdfbox.util.Vector;

import lombok.experimental.UtilityClass;
import lombok.extern.slf4j.Slf4j;

import stirling.software.proprietary.formdetection.model.DetectedField;

@Slf4j
@UtilityClass
public class OccupiedAreaFilter {

    static final double WIDGET_OVERLAP_RATIO = 0.5;

    /**
     * {@code occupied} counts detections over an existing field or value; {@code unchecked} counts
     * those dropped because their page's annotations could not be read, so they were never compared
     * with existing fields.
     */
    public record Result(List<DetectedField> kept, int occupied, int unchecked) {}

    public Result filter(PDDocument document, List<DetectedField> detections) {
        List<DetectedField> kept = new ArrayList<>();
        int occupied = 0;
        int unchecked = 0;
        int pageCount = document.getNumberOfPages();
        List<Optional<List<Box>>> widgetsByPage = new ArrayList<>(pageCount);
        List<List<Point>> glyphsByPage = new ArrayList<>(pageCount);
        for (int i = 0; i < pageCount; i++) {
            widgetsByPage.add(null);
            glyphsByPage.add(null);
        }
        for (DetectedField detection : detections) {
            int page = detection.page();
            if (page < 0 || page >= pageCount) {
                kept.add(detection);
                continue;
            }
            if (widgetsByPage.get(page) == null) {
                widgetsByPage.set(page, widgetBoxes(document, page));
            }
            Optional<List<Box>> widgets = widgetsByPage.get(page);
            if (widgets.isEmpty()) {
                unchecked++;
                continue;
            }
            Box box = Box.of(detection.rectInPdfPoints());
            if (overlapsWidget(box, widgets.get())) {
                occupied++;
                continue;
            }
            if ("text".equals(detection.type())) {
                if (glyphsByPage.get(page) == null) {
                    glyphsByPage.set(page, glyphCentres(document, page));
                }
                if (containsGlyph(box, glyphsByPage.get(page))) {
                    occupied++;
                    continue;
                }
            }
            kept.add(detection);
        }
        return new Result(kept, occupied, unchecked);
    }

    private boolean overlapsWidget(Box box, List<Box> widgets) {
        for (Box widget : widgets) {
            double shared = box.intersectionArea(widget);
            if (shared <= 0) {
                continue;
            }
            if (shared >= WIDGET_OVERLAP_RATIO * box.area()
                    || shared >= WIDGET_OVERLAP_RATIO * widget.area()) {
                return true;
            }
        }
        return false;
    }

    private boolean containsGlyph(Box box, List<Point> glyphs) {
        for (Point glyph : glyphs) {
            if (box.contains(glyph)) {
                return true;
            }
        }
        return false;
    }

    private Optional<List<Box>> widgetBoxes(PDDocument document, int pageIndex) {
        List<PDAnnotation> annotations;
        try {
            annotations = document.getPage(pageIndex).getAnnotations();
        } catch (IOException e) {
            // Unreadable annotations may hide existing fields, so this page gets no new ones.
            log.debug("Annotation read failed on page {}: {}", pageIndex + 1, e.getMessage());
            return Optional.empty();
        }
        List<Box> boxes = new ArrayList<>();
        for (PDAnnotation annotation : annotations) {
            // Text typed onto a flat form (Fill & Sign, Add Text) is a FreeText annotation.
            if (!(annotation instanceof PDAnnotationWidget
                    || annotation instanceof PDAnnotationFreeText)) {
                continue;
            }
            PDRectangle rect = annotation.getRectangle();
            if (rect == null) {
                continue;
            }
            Box box =
                    new Box(
                            Math.min(rect.getLowerLeftX(), rect.getUpperRightX()),
                            Math.min(rect.getLowerLeftY(), rect.getUpperRightY()),
                            Math.max(rect.getLowerLeftX(), rect.getUpperRightX()),
                            Math.max(rect.getLowerLeftY(), rect.getUpperRightY()));
            if (box.area() > 0) {
                boxes.add(box);
            }
        }
        return Optional.of(boxes);
    }

    private List<Point> glyphCentres(PDDocument document, int pageIndex) {
        PDRectangle crop = document.getPage(pageIndex).getCropBox();
        GlyphCollector collector = new GlyphCollector(crop.getLowerLeftX(), crop.getLowerLeftY());
        collector.setSortByPosition(false);
        collector.setStartPage(pageIndex + 1);
        collector.setEndPage(pageIndex + 1);
        try {
            collector.getText(document);
        } catch (IOException | RuntimeException e) {
            // Unreadable text must not fail the apply; keep this page's detections instead.
            log.debug("Glyph scan failed on page {}: {}", pageIndex + 1, e.getMessage());
            return List.of();
        }
        return collector.centres;
    }

    private static final class GlyphCollector extends PDFTextStripper {
        private final float cropLlx;
        private final float cropLly;
        private final List<Point> centres = new ArrayList<>();

        GlyphCollector(float cropLlx, float cropLly) {
            this.cropLlx = cropLlx;
            this.cropLly = cropLly;
        }

        @Override
        protected void processTextPosition(TextPosition text) {
            String unicode = text.getUnicode();
            if (unicode == null || unicode.codePoints().noneMatch(Character::isLetterOrDigit)) {
                return;
            }
            Matrix m = text.getTextMatrix();
            Vector advance = advance(text);
            double along = advance.getX() / 2;
            double up = advance.getY() / 2 + 0.35;
            double x = m.getTranslateX() + along * m.getScaleX() + up * m.getShearX() + cropLlx;
            double y = m.getTranslateY() + along * m.getShearY() + up * m.getScaleY() + cropLly;
            centres.add(new Point(x, y));
        }

        private Vector advance(TextPosition text) {
            PDFont font = text.getFont();
            float ax = 0;
            float ay = 0;
            if (font != null) {
                for (int code : text.getCharacterCodes()) {
                    try {
                        Vector displacement = font.getDisplacement(code);
                        ax += displacement.getX();
                        ay += displacement.getY();
                    } catch (IOException e) {
                        return new Vector(0, 0);
                    }
                }
            }
            return new Vector(ax, ay);
        }
    }

    private record Point(double x, double y) {}

    private record Box(double x0, double y0, double x1, double y1) {
        static Box of(DetectedField.RectPt r) {
            return new Box(r.x(), r.y(), r.x() + r.w(), r.y() + r.h());
        }

        double area() {
            return Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
        }

        double intersectionArea(Box other) {
            double w = Math.min(x1, other.x1) - Math.max(x0, other.x0);
            double h = Math.min(y1, other.y1) - Math.max(y0, other.y0);
            return w <= 0 || h <= 0 ? 0 : w * h;
        }

        boolean contains(Point p) {
            return p.x() >= x0 && p.x() <= x1 && p.y() >= y0 && p.y() <= y1;
        }
    }
}
