package stirling.software.proprietary.pdf;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;
import java.util.stream.Collectors;

import org.junit.jupiter.api.Test;

import stirling.software.jpdfium.text.TextChar;
import stirling.software.jpdfium.text.TextLine;
import stirling.software.jpdfium.text.TextWord;

class PageFurnitureTest {

    private static final float PAGE_HEIGHT = 800f;

    private static Line line(String text, float y) {
        List<TextChar> chars = new ArrayList<>();
        for (int i = 0; i < text.length(); i++) {
            chars.add(new TextChar(i, text.charAt(i), 50f + i * 6f, y, 6f, 10f, "Helvetica", 10f));
        }
        TextWord word = new TextWord(chars, 50f, y, text.length() * 6f, 10f);
        return new Line(new TextLine(List.of(word), 50f, y, text.length() * 6f, 10f));
    }

    private static Line twoColumnRow(String left, String right, float y) {
        TextWord a = word(left, 50f, y);
        TextWord b = word(right, 400f, y);
        return new Line(new TextLine(List.of(a, b), 50f, y, 400f, 10f));
    }

    private static TextWord word(String text, float x, float y) {
        List<TextChar> chars = new ArrayList<>();
        for (int i = 0; i < text.length(); i++) {
            chars.add(new TextChar(i, text.charAt(i), x + i * 6f, y, 6f, 10f, "Helvetica", 10f));
        }
        return new TextWord(chars, x, y, text.length() * 6f, 10f);
    }

    private static PageFurniture.Page page(int index, Line... lines) {
        return new PageFurniture.Page(List.of(lines), PAGE_HEIGHT);
    }

    private static List<String> texts(List<Line> lines) {
        return lines.stream().map(l -> l.text).collect(Collectors.toList());
    }

    @Test
    void removesRepeatedRunningHeaderAndFooterAcrossPages() {
        List<PageFurniture.Page> pages =
                List.of(
                        page(
                                0,
                                line("Quarterly Report", 770f),
                                line("Body page one", 400f),
                                line("Page 1 of 3", 20f)),
                        page(
                                1,
                                line("Quarterly Report", 770f),
                                line("Body page two", 400f),
                                line("Page 2 of 3", 20f)),
                        page(
                                2,
                                line("Quarterly Report", 770f),
                                line("Body page three", 400f),
                                line("Page 3 of 3", 20f)));

        PageFurniture.Result result = PageFurniture.detect(pages);

        assertEquals(6, result.removedCount());
        for (int i = 0; i < pages.size(); i++) {
            assertEquals(
                    List.of("Body page " + (i == 0 ? "one" : i == 1 ? "two" : "three")),
                    texts(result.lines(i)));
        }
        assertTrue(
                result.removed().stream().allMatch(f -> f.band() != null && !f.text().isBlank()));
        assertEquals(
                3,
                result.removed().stream()
                        .filter(f -> f.kind() == Furniture.Kind.PAGE_NUMBER)
                        .count());
        assertEquals(
                3,
                result.removed().stream()
                        .filter(f -> f.kind() == Furniture.Kind.RUNNING_TITLE)
                        .count());
    }

    @Test
    void removesPageNumbersWithDifferentDecorationsAndFormats() {
        List<PageFurniture.Page> pages =
                List.of(
                        page(0, line("Body one", 400f), line("- 1 -", 20f)),
                        page(1, line("Body two", 400f), line("Page 2", 20f)),
                        page(2, line("Body three", 400f), line("3 / 4", 20f)),
                        page(3, line("Body four", 400f), line("4", 20f)));

        PageFurniture.Result result = PageFurniture.detect(pages);

        assertEquals(4, result.removedCount());
        for (int i = 0; i < 4; i++) {
            assertEquals(
                    List.of("Body " + new String[] {"one", "two", "three", "four"}[i]),
                    texts(result.lines(i)));
        }
        assertTrue(result.removed().stream().allMatch(f -> f.kind() == Furniture.Kind.PAGE_NUMBER));
    }

    @Test
    void preservesUniqueTopLineAndBodyOnASinglePage() {
        Line top = line("Unique heading", 770f);
        Line body = line("Body text", 400f);
        Line number = line("4", 20f);
        List<PageFurniture.Page> pages = List.of(page(0, top, body, number));

        PageFurniture.Result result = PageFurniture.detect(pages);

        assertEquals(1, result.removedCount());
        assertEquals(List.of("Unique heading", "Body text"), texts(result.lines(0)));
        assertFalse(texts(result.lines(0)).contains("4"));
    }

    @Test
    void repeatedMultiColumnTopRowsAreNotRunningHeaders() {
        List<PageFurniture.Page> pages =
                List.of(
                        page(0, twoColumnRow("Item", "Qty", 770f), line("Body one", 400f)),
                        page(1, twoColumnRow("Item", "Qty", 770f), line("Body two", 400f)));

        PageFurniture.Result result = PageFurniture.detect(pages);

        assertEquals(0, result.removedCount());
        assertEquals(List.of("Item Qty", "Body one"), texts(result.lines(0)));
        assertEquals(List.of("Item Qty", "Body two"), texts(result.lines(1)));
    }

    @Test
    void repeatedMidPageTextAndMismatchedBandAreNotRemoved() {
        List<PageFurniture.Page> pages =
                List.of(
                        page(0, line("Body intro", 400f), line("Same text", 300f)),
                        page(1, line("Body intro", 400f), line("Same text", 300f)));

        PageFurniture.Result result = PageFurniture.detect(pages);

        assertEquals(0, result.removedCount());
        assertEquals(List.of("Body intro", "Same text"), texts(result.lines(0)));
        assertEquals(List.of("Body intro", "Same text"), texts(result.lines(1)));
    }
}
