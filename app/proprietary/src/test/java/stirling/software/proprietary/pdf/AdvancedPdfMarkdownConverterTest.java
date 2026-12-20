package stirling.software.proprietary.pdf;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Stream;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.Disabled;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

import stirling.software.common.pdf.MarkdownBlock;
import stirling.software.common.pdf.MarkdownBlocks;
import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.text.TextChar;
import stirling.software.jpdfium.text.TextLine;
import stirling.software.jpdfium.text.TextWord;

/**
 * Accuracy and robustness tests comparing output against hand-authored golden Markdown. {@link
 * #gatedFixtures()} gates CI; {@link #wipFixtures()} is disabled.
 */
class AdvancedPdfMarkdownConverterTest {

    /** Accuracy threshold: output must share at least this fraction of content with the golden. */
    private static final double THRESHOLD = 0.95;

    @TempDir Path tmp;

    /** Fixtures that meet the accuracy threshold today and therefore gate CI. */
    static Stream<Arguments> gatedFixtures() {
        return Stream.of(
                Arguments.of("multi-column-test_lorem.pdf", "multi-column-test_lorem.md"),
                Arguments.of("bordered-table-test_widget.pdf", "bordered-table-test_widget.md"),
                Arguments.of("many-tables-test_stress.pdf", "many-tables-test_stress.md"));
    }

    /** Fixtures still below the threshold; tracked here, enable locally to iterate. */
    static Stream<Arguments> wipFixtures() {
        return Stream.of(
                Arguments.of(
                        "wrapped-cell-test_expense-report.pdf",
                        "wrapped-cell-test_expense-report.md"));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("gatedFixtures")
    void convertMatchesGoldenMarkdown(String pdfName, String mdName) throws IOException {
        assertConversionMatchesGolden(pdfName, mdName);
    }

    @Disabled("WIP fixtures below the accuracy threshold; enable locally to iterate")
    @ParameterizedTest(name = "{0}")
    @MethodSource("wipFixtures")
    void convertMatchesGoldenMarkdownWip(String pdfName, String mdName) throws IOException {
        assertConversionMatchesGolden(pdfName, mdName);
    }

    /**
     * Degenerate geometry must not crash the converter: a text matrix can place a word past {@link
     * Integer#MAX_VALUE}, which used to size an {@code int[]} from the span.
     */
    @Test
    void columnDetectionSurvivesDegenerateGeometry() {
        // x ≈ 2.5e9 is past Integer.MAX_VALUE; combined with a near-origin word it yields an
        // implausible span that the pre-fix code turned into a fatal array allocation.
        List<TextLine> rows = new ArrayList<>();
        for (int r = 0; r < 4; r++) {
            float y = 400f - r * 12f;
            TextWord near = new TextWord(List.of(), 50f, y, 30f, 10f);
            TextWord far = new TextWord(List.of(), 2_500_000_000f, y, 30f, 10f);
            rows.add(new TextLine(List.of(near, far), 50f, y, 2_499_999_980f, 10f));
        }

        List<float[]> columns = assertDoesNotThrow(() -> ColumnRanges.fromTextLines(rows));
        assertTrue(
                columns.isEmpty(),
                "implausible page span should disable column detection, not allocate from it");
    }

    @Test
    @Timeout(20)
    void gutterScanTerminatesOnCoordinatesBeyondFloatPrecision() {
        // Past 2^24 a float cannot represent x + 1, so a float-stepped scan over a crafted text
        // matrix stops advancing and spins forever - wedging the process-wide jpdfium lock with it.
        List<TextLine> rows = new ArrayList<>();
        for (int r = 0; r < 10; r++) {
            float y = 400f - r * 12f;
            float x = 20_000_000f;
            TextWord w = new TextWord(List.of(), x, y, 200f, 10f);
            rows.add(new TextLine(List.of(w), x, y, 200f, 10f));
        }

        List<Float> gutters = assertDoesNotThrow(() -> ColumnLayout.guttersFromTextLines(rows));
        assertTrue(
                gutters.isEmpty(),
                "every candidate band is crossed by every line, so no gutter is found");
    }

    /**
     * Three-column prose aligns across rows exactly as cells do. What tells them apart is a keying
     * column of short values and cells that do not run on.
     */
    @Test
    void multiColumnProseIsNotATable() {
        List<String[]> prose =
                List.of(
                        new String[] {
                            "The SS Pack can reduce the information acquisition time by",
                            "returning all the information that matches",
                            "the user's search intent and the query behind it"
                        },
                        new String[] {
                            "Unlike existing search systems that only return information",
                            "limited to the entered search keywords, this pack",
                            "returns all relevant data meeting the search intent"
                        });
        assertTrue(
                TableShape.everyColumnIsProse(prose, 3),
                "three columns of running sentences are a page layout, not a table");
    }

    @Test
    void wideTableWithLongCellsStaysATable() {
        // The prose test must not fire on a real table just because one column runs long: the
        // short "Jurisdiction" and yes/no columns are what key the rows.
        List<String[]> table =
                List.of(
                        new String[] {
                            "Argentina",
                            "Y",
                            "Prohibition on ownership of property that contains or borders water"
                        },
                        new String[] {
                            "Australia",
                            "N",
                            "Approval is needed from the Treasurer if the acquisition is large"
                        });
        assertTrue(!TableShape.everyColumnIsProse(table, 3), "a keyed table is a table");
    }

    @Test
    void splitApostropheIsClosedUpInCells() {
        // PDFium splits on its own bounding boxes, so a tight apostrophe arrives as its own word.
        assertEquals("the firm's returns", WordGeometry.rejoinContractions("the firm ' s returns"));
        assertEquals("Don’t know", WordGeometry.rejoinContractions("Don ’ t know"));
        // An opening quote has real space around it and must keep it.
        assertEquals("he said ' hello", WordGeometry.rejoinContractions("he said ' hello"));
    }

    /** A line of Han text has no spaces, so the word-count heading guard cannot measure it. */
    private static List<TextWord> cjkWords(String text, String font) {
        List<TextChar> chars = new ArrayList<>(text.length());
        for (int i = 0; i < text.length(); i++) {
            chars.add(new TextChar(i, text.charAt(i), 50f + i * 12f, 400f, 12f, 12f, font, 12f));
        }
        return List.of(new TextWord(chars, 50f, 400f, text.length() * 12f, 12f));
    }

    @Test
    void boldCjkParagraphIsNotPromotedToAHeading() {
        String paragraph =
                "\u672c\u898f\u7d04\u306f\u3001\u5f53\u793e\u304c\u63d0\u4f9b\u3059\u308b"
                        + "\u672c\u30b5\u30fc\u30d3\u30b9\u306e\u5229\u7528\u6761\u4ef6\u3092"
                        + "\u5b9a\u3081\u308b\u3082\u306e\u3067\u3042\u308a\u3001\u5229\u7528"
                        + "\u8005\u306e\u7686\u3055\u307e\u306b\u306f\u672c\u898f\u7d04\u306b"
                        + "\u5f93\u3063\u3066\u3054\u5229\u7528\u3044\u305f\u3060\u304d\u307e\u3059\u3002";
        List<TextWord> words = cjkWords(paragraph, "NotoSansCJKjp-Bold");
        assertEquals(
                "",
                HeadingDetector.headingPrefix(
                        paragraph, 12f, words, 12f, 12f, "NotoSansCJKjp-Regular", true),
                "a bold paragraph in a script with no word spaces is body text, not a heading");
        assertFalse(
                HeadingDetector.isBoldLabel(paragraph, words),
                "a paragraph ending in an ideographic stop is a sentence, not a bold label");

        // The guard must not cost the short headings it is meant to keep.
        String heading = "\u7b2c\u4e09\u7ae0 \u5b9f\u88c5\u306e\u6982\u8981";
        assertEquals(
                "### ",
                HeadingDetector.headingPrefix(
                        heading,
                        12f,
                        cjkWords(heading, "NotoSansCJKjp-Bold"),
                        12f,
                        12f,
                        "NotoSansCJKjp-Regular",
                        true),
                "a short isolated bold CJK line is still a heading");
    }

    /** A word of {@code text} whose glyphs start at x, each {@code charWidth} wide. */
    private static TextWord word(String text, float x, float y, float charWidth) {
        List<TextChar> chars = new ArrayList<>(text.length());
        for (int i = 0; i < text.length(); i++) {
            chars.add(
                    new TextChar(
                            i,
                            text.charAt(i),
                            x + i * charWidth,
                            y,
                            charWidth,
                            10f,
                            "Helvetica",
                            10f));
        }
        return new TextWord(chars, x, y, text.length() * charWidth, 10f);
    }

    private static Line line(float y, TextWord... words) {
        float left = words[0].x();
        float right = words[words.length - 1].x() + words[words.length - 1].width();
        return new Line(new TextLine(List.of(words), left, y, right - left, 10f));
    }

    /** A whitespace-aligned two-column block on the left of the page, six rows deep. */
    private static List<Line> leftWordGrid() {
        List<Line> lines = new ArrayList<>();
        for (int r = 0; r < 6; r++) {
            float y = 700f - r * 14f;
            lines.add(line(y, word("Alpha" + r, 50f, y, 6f), word("Beta" + r, 130f, y, 6f)));
        }
        return lines;
    }

    private static String renderAll(List<TableBlock> blocks) {
        StringBuilder sb = new StringBuilder();
        for (TableBlock b : blocks) {
            sb.append(b.render());
        }
        return sb.toString();
    }

    /**
     * A bordered table beside a whitespace-aligned one shares only its vertical band. Pairing them
     * gave the word grid the border's column bands, which rejected it and deleted both.
     */
    @Test
    void borderedTableBesideAWordGridDoesNotSwallowIt() {
        List<Line> lines = leftWordGrid();
        // Cells too close together to read as a word grid: the border is the only evidence here.
        lines.add(line(700f, word("Foo", 360f, 700f, 6f), word("Baz", 392f, 700f, 6f)));
        lines.add(line(670f, word("Qux", 360f, 670f, 6f), word("Zed", 392f, 670f, 6f)));

        List<PageRules.Rule> horizontal =
                List.of(
                        new PageRules.Rule(712f, 350f, 424f),
                        new PageRules.Rule(686f, 350f, 424f),
                        new PageRules.Rule(660f, 350f, 424f));
        List<PageRules.Rule> vertical =
                List.of(
                        new PageRules.Rule(350f, 660f, 712f),
                        new PageRules.Rule(387f, 660f, 712f),
                        new PageRules.Rule(424f, 660f, 712f));

        List<TableBlock> blocks = TableFinder.find(lines, PageRules.of(horizontal, vertical), 1);
        String rendered = renderAll(blocks);

        assertTrue(rendered.contains("Alpha0"), "the word-grid table must survive: " + rendered);
        assertTrue(rendered.contains("Foo"), "the bordered table must survive: " + rendered);
        for (TableBlock b : blocks) {
            assertFalse(b.render().isBlank(), "a block that renders to nothing keeps its lines");
        }
    }

    /**
     * A short line far to the right shares the table's vertical band and nothing else; absorbing it
     * as a wrapped cell both corrupted the row and removed the line from the prose stream.
     */
    @Test
    void distantLineIsNotAbsorbedAsAWrappedCell() {
        List<Line> lines = leftWordGrid();
        lines.add(line(680f, word("Foo", 360f, 680f, 6f)));
        lines.add(line(650f, word("Bar", 460f, 650f, 6f)));

        List<TableBlock> blocks = TableFinder.find(lines, PageRules.EMPTY, 1);
        assertEquals(1, blocks.size(), "one word-grid table");
        String rendered = blocks.get(0).render();
        assertFalse(rendered.contains("Foo"), "a line 200pt away is not a cell: " + rendered);
        assertFalse(rendered.contains("Bar"), "a line 300pt away is not a cell: " + rendered);
        for (List<Line> row : blocks.get(0).rows()) {
            assertEquals(1, row.size(), "each row is its own anchor line, with nothing absorbed");
        }
    }

    /**
     * The guards reject a grid whose columns leave only one band filled. Such a block must not be
     * emitted at all: it claims its lines out of the prose stream and then renders nothing.
     */
    @Test
    void blockRejectedByTheGridGuardsIsNotEmitted() {
        List<List<Line>> rows = new ArrayList<>();
        for (Line l : leftWordGrid()) {
            rows.add(new ArrayList<>(List.of(l)));
        }
        // Both columns of words sit inside the second band, so only one band carries text.
        List<float[]> cols = List.of(new float[] {0f, 10f}, new float[] {10f, 600f});
        TableBlock blank = new TableBlock(rows, 700f, 630f, cols, true, RowSource.WORDS, 1);

        assertTrue(blank.render().isBlank(), "the fixture must be a block that renders nothing");
        assertTrue(
                TableFinder.renderable(List.of(blank)).isEmpty(),
                "a block that renders nothing must not claim its lines");
    }

    /**
     * A crafted PDF can draw thousands of disjoint rules; partitioning used to cost O(N^2) retained
     * memory, so it must stay linear and bounded.
     */
    @Test
    @Timeout(20)
    void ruledTablePartitionSurvivesPathologicalGrid() {
        // 4000 rules that never cross, so every one is its own component: the shape that made the
        // old code allocate 4000 arrays of 4001 ints, kept under the crossing-test budget.
        List<PageRules.Rule> horizontal = new ArrayList<>();
        List<PageRules.Rule> vertical = new ArrayList<>();
        for (int i = 0; i < 2_000; i++) {
            horizontal.add(new PageRules.Rule(i * 10f, 0f, 20f));
            vertical.add(new PageRules.Rule(1_000_000f + i * 10f, -50f, -30f));
        }

        int components = assertDoesNotThrow(() -> RuleGrid.componentCount(horizontal, vertical));
        // 4000 disjoint rules would be 4000 components; the cap is what keeps this bounded.
        assertEquals(256, components, "component count must stay bounded");
    }

    @Test
    @Timeout(20)
    void ruledTablePartitionBailsOutOnOperatorFlood() {
        // Enough levels that the pairwise crossing scan alone would dominate the request.
        List<PageRules.Rule> horizontal = new ArrayList<>();
        List<PageRules.Rule> vertical = new ArrayList<>();
        for (int i = 0; i < 20_000; i++) {
            horizontal.add(new PageRules.Rule(i * 10f, 0f, 20f));
            vertical.add(new PageRules.Rule(1_000_000f + i * 10f, -50f, -30f));
        }

        assertTrue(
                RuleGrid.componentCount(horizontal, vertical) == 0,
                "a rule flood should disable ruled-table detection, not scan it");
    }

    /**
     * The block list carries the pages a reader would cite, so it must survive a page break: this
     * fixture's third table runs off page 2 and is stitched back together on page 3.
     */
    @Test
    void blocksCarryPagesAndAStitchedTableSpansThePageBreak() throws IOException {
        Path pdfPath = copyFixture("many-tables-test_stress.pdf");

        List<MarkdownBlock> blocks;
        int pageCount;
        try (PdfDocument doc = PdfDocument.open(pdfPath)) {
            pageCount = doc.pageCount();
            blocks = new AdvancedPdfMarkdownConverter().extractBlocks(doc);
        }

        assertFalse(blocks.isEmpty(), "the fixture has text on every page");
        Set<Integer> covered = new TreeSet<>();
        int previousStart = 0;
        for (MarkdownBlock block : blocks) {
            assertTrue(block.pageStart() >= 1, "page numbers are 1-based: " + block.pageStart());
            assertTrue(block.pageEnd() >= block.pageStart(), "pageEnd cannot precede pageStart");
            assertTrue(block.pageEnd() <= pageCount, "pageEnd cannot exceed the document");
            assertTrue(block.pageStart() >= previousStart, "blocks come out in reading order");
            previousStart = block.pageStart();
            for (int p = block.pageStart(); p <= block.pageEnd(); p++) {
                covered.add(p);
            }
        }
        assertEquals(pageCount, covered.size(), "every page of the fixture contributes a block");

        List<MarkdownBlock> spanning =
                blocks.stream().filter(b -> b.pageEnd() > b.pageStart()).toList();
        assertEquals(1, spanning.size(), "only the stitched table spans a page break");
        MarkdownBlock stitched = spanning.getFirst();
        assertEquals(2, stitched.pageStart());
        assertEquals(3, stitched.pageEnd());
        assertTrue(stitched.markdown().startsWith("|"), "the stitched block is the GFM table");
    }

    @Test
    void headingPathsFollowTheHeadingStack() throws IOException {
        Path pdfPath = copyFixture("many-tables-test_stress.pdf");

        List<MarkdownBlock> blocks;
        try (PdfDocument doc = PdfDocument.open(pdfPath)) {
            blocks = new AdvancedPdfMarkdownConverter().extractBlocks(doc);
        }

        int subIndex = indexOfMarkdown(blocks, "## Section 3 Heading");
        assertEquals(
                List.of("Section 2 Heading", "Section 3 Heading"),
                blocks.get(subIndex).headingPath(),
                "a heading includes itself under its parent");
        assertEquals(
                blocks.get(subIndex).headingPath(),
                blocks.get(subIndex + 1).headingPath(),
                "the block under a heading inherits its chain");

        int topIndex = indexOfMarkdown(blocks, "# Section 5 Heading");
        assertEquals(
                List.of("Section 5 Heading"),
                blocks.get(topIndex).headingPath(),
                "a top-level heading pops everything below it");
    }

    /**
     * Heading and body are both 12pt here, so the detector cannot have scored a heading level 1 on
     * size: bold body-size headings score level 3, and only the document-wide rebase makes them 1.
     */
    @Test
    void headingLevelsAreRebasedBeforeBlocksAreHandedOut() throws IOException {
        Path pdfPath = boldBodySizeHeadingsPdf();

        List<MarkdownBlock> blocks;
        try (PdfDocument doc = PdfDocument.open(pdfPath)) {
            blocks = new AdvancedPdfMarkdownConverter().extractBlocks(doc);
        }

        List<String> headings =
                blocks.stream()
                        .map(MarkdownBlock::markdown)
                        .filter(md -> MarkdownBlocks.headingLevel(md) > 0)
                        .toList();
        assertEquals(List.of("# Overview", "# Retention"), headings);
        assertEquals(
                List.of("Overview"),
                blocks.get(1).headingPath(),
                "heading paths are derived after the rebase");
    }

    @Test
    void repeatedPageFurnitureIsExcludedFromMarkdown() throws IOException {
        Path pdfPath = tmp.resolve("furniture.pdf");
        try (PDDocument doc = new PDDocument()) {
            PDType1Font body = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
            String[] bodies = {
                "Body content page one.", "Body content page two.", "Body content page three."
            };
            for (int i = 0; i < 3; i++) {
                PDPage page = new PDPage(PDRectangle.LETTER);
                doc.addPage(page);
                try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
                    writeLineAt(cs, body, "Quarterly Report", 72f, 760f);
                    writeLineAt(cs, body, bodies[i], 72f, 400f);
                    writeLineAt(cs, body, "Page " + (i + 1) + " of 3", 72f, 28f);
                }
            }
            doc.save(pdfPath.toFile());
        }

        String markdown;
        try (PdfDocument doc = PdfDocument.open(pdfPath)) {
            markdown = new AdvancedPdfMarkdownConverter().convert(doc);
        }

        assertTrue(markdown.contains("Body content page one."), markdown);
        assertTrue(markdown.contains("Body content page two."), markdown);
        assertTrue(markdown.contains("Body content page three."), markdown);
        assertFalse(markdown.contains("Quarterly Report"), markdown);
        assertFalse(markdown.contains("Page 1 of 3"), markdown);
        assertFalse(markdown.contains("Page 2 of 3"), markdown);
        assertFalse(markdown.contains("Page 3 of 3"), markdown);
    }

    private static void writeLineAt(
            PDPageContentStream cs, PDType1Font font, String text, float x, float y)
            throws IOException {
        cs.beginText();
        cs.setFont(font, 10f);
        cs.newLineAtOffset(x, y);
        cs.showText(text);
        cs.endText();
    }

    private static final List<String> OVERVIEW_BODY =
            List.of(
                    "The widget service records every request it receives.",
                    "Each record keeps the caller, the outcome and the time taken.");

    private static final List<String> RETENTION_BODY =
            List.of(
                    "Records are kept for ninety days and then deleted.",
                    "A deletion is itself recorded so the audit trail stays whole.");

    /** Two sections whose headings are set in the body size, bold, each on its own block. */
    private Path boldBodySizeHeadingsPdf() throws IOException {
        Path pdfPath = tmp.resolve("bold-body-size-headings.pdf");
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage(PDRectangle.LETTER);
            doc.addPage(page);
            PDType1Font body = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
            PDType1Font bold = new PDType1Font(Standard14Fonts.FontName.HELVETICA_BOLD);
            try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
                // The extra leading is what makes each heading isolated enough to be detected.
                float y = writeLine(cs, bold, "Overview", 720f) - 24f;
                for (String line : OVERVIEW_BODY) {
                    y = writeLine(cs, body, line, y);
                }
                y = writeLine(cs, bold, "Retention", y - 30f) - 24f;
                for (String line : RETENTION_BODY) {
                    y = writeLine(cs, body, line, y);
                }
            }
            doc.save(pdfPath.toFile());
        }
        return pdfPath;
    }

    /** Writes one 12pt line at the left margin and returns the next baseline. */
    private static float writeLine(PDPageContentStream cs, PDType1Font font, String text, float y)
            throws IOException {
        cs.beginText();
        cs.setFont(font, 12f);
        cs.newLineAtOffset(72f, y);
        cs.showText(text);
        cs.endText();
        return y - 15f;
    }

    private static int indexOfMarkdown(List<MarkdownBlock> blocks, String markdown) {
        for (int i = 0; i < blocks.size(); i++) {
            if (blocks.get(i).markdown().equals(markdown)) {
                return i;
            }
        }
        fail("No block rendered as '" + markdown + "'");
        return -1;
    }

    private Path copyFixture(String pdfName) throws IOException {
        Path pdfPath = tmp.resolve(pdfName);
        try (InputStream in =
                getClass().getResourceAsStream("/pdf-ingestion-fixtures/" + pdfName)) {
            if (in == null) {
                fail("Fixture not found on classpath: /pdf-ingestion-fixtures/" + pdfName);
            }
            Files.copy(in, pdfPath);
        }
        return pdfPath;
    }

    private void assertConversionMatchesGolden(String pdfName, String mdName) throws IOException {
        Path pdfPath = copyFixture(pdfName);

        String actual;
        try (PdfDocument doc = PdfDocument.open(pdfPath)) {
            actual = new AdvancedPdfMarkdownConverter().convert(doc);
        }

        String expected;
        try (InputStream in = getClass().getResourceAsStream("/pdf-ingestion-fixtures/" + mdName)) {
            if (in == null) {
                fail("Golden file not found on classpath: /pdf-ingestion-fixtures/" + mdName);
            }
            expected = new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }

        // Image placeholders are not scored: their body text is a TODO rather than real content, so
        // comparing it would penalise output for matching a placeholder we intend to replace.
        expected = stripImagePlaceholders(expected);
        actual = stripImagePlaceholders(actual);

        double similarity = similarity(expected, actual);
        if (similarity < THRESHOLD) {
            fail(
                    String.format(
                            "Markdown output differs from golden file '%s' by %.1f%% (threshold %.0f%%):%n%s",
                            mdName,
                            (1.0 - similarity) * 100,
                            (1.0 - THRESHOLD) * 100,
                            unifiedDiff(expected, actual)));
        }
    }

    /** Substring identifying an image-placeholder line, which is excluded from scoring. */
    private static final String IMAGE_PLACEHOLDER_MARKER = "Image intentionally redacted";

    /**
     * Removes non-content lines: image placeholders, and GFM separator rows whose exact dash count
     * is cosmetic.
     */
    private static String stripImagePlaceholders(String md) {
        StringBuilder sb = new StringBuilder();
        for (String line : md.split("\n", -1)) {
            if (line.contains(IMAGE_PLACEHOLDER_MARKER)
                    || line.strip().startsWith("<image redacted")
                    || isTableSeparatorRow(line)) {
                continue;
            }
            if (!sb.isEmpty()) {
                sb.append('\n');
            }
            sb.append(line);
        }
        return sb.toString();
    }

    /** True for a GFM table separator row, e.g. {@code |---|:--:|---|} (only |, -, :, space). */
    private static boolean isTableSeparatorRow(String line) {
        String t = line.strip();
        if (!t.contains("-")) {
            return false;
        }
        return t.chars().allMatch(c -> c == '|' || c == '-' || c == ':' || c == ' ');
    }

    /**
     * Character-level similarity: the fraction of expected characters in the LCS. O(n*m), fine for
     * small goldens.
     */
    private static double similarity(String expected, String actual) {
        if (expected.isEmpty() && actual.isEmpty()) return 1.0;
        if (expected.isEmpty() || actual.isEmpty()) return 0.0;
        // Strip all whitespace for a content-focused comparison
        String e = expected.replaceAll("\\s+", " ").strip();
        String a = actual.replaceAll("\\s+", " ").strip();
        int lcs = lcsLength(e, a);
        return (double) lcs / Math.max(e.length(), a.length());
    }

    private static int lcsLength(String a, String b) {
        // Use two-row DP to keep memory reasonable
        int m = a.length(), n = b.length();
        int[] prev = new int[n + 1];
        int[] curr = new int[n + 1];
        for (int i = 1; i <= m; i++) {
            for (int j = 1; j <= n; j++) {
                if (a.charAt(i - 1) == b.charAt(j - 1)) {
                    curr[j] = prev[j - 1] + 1;
                } else {
                    curr[j] = Math.max(curr[j - 1], prev[j]);
                }
            }
            int[] tmp = prev;
            prev = curr;
            curr = tmp;
            java.util.Arrays.fill(curr, 0);
        }
        return prev[n];
    }

    private static String unifiedDiff(String expected, String actual) {
        String[] expectedLines = expected.split("\n", -1);
        String[] actualLines = actual.split("\n", -1);

        List<String> diff = new ArrayList<>();
        diff.add("--- expected");
        diff.add("+++ actual");

        int maxLines = Math.max(expectedLines.length, actualLines.length);
        int context = 3;
        boolean inHunk = false;
        int hunkStart = -1;
        List<String> hunkLines = new ArrayList<>();

        for (int i = 0; i < maxLines; i++) {
            String exp = i < expectedLines.length ? expectedLines[i] : null;
            String act = i < actualLines.length ? actualLines[i] : null;

            boolean changed = exp == null || act == null || !exp.equals(act);
            if (changed) {
                if (!inHunk) {
                    inHunk = true;
                    hunkStart = Math.max(0, i - context);
                    // add context lines before change
                    for (int c = hunkStart; c < i; c++) {
                        hunkLines.add(" " + (c < expectedLines.length ? expectedLines[c] : ""));
                    }
                }
                if (exp != null) hunkLines.add("-" + exp);
                if (act != null) hunkLines.add("+" + act);
            } else {
                if (inHunk) {
                    hunkLines.add(" " + exp);
                    // check if we're far enough past the last change to close the hunk
                    boolean moreChanges = false;
                    for (int j = i + 1; j < Math.min(i + context, maxLines); j++) {
                        String e2 = j < expectedLines.length ? expectedLines[j] : null;
                        String a2 = j < actualLines.length ? actualLines[j] : null;
                        if (e2 == null || a2 == null || !e2.equals(a2)) {
                            moreChanges = true;
                            break;
                        }
                    }
                    if (!moreChanges && (i - hunkStart) >= context) {
                        diff.add("@@ -" + (hunkStart + 1) + " @@");
                        diff.addAll(hunkLines);
                        hunkLines.clear();
                        inHunk = false;
                    }
                }
            }
        }

        if (inHunk && !hunkLines.isEmpty()) {
            diff.add("@@ -" + (hunkStart + 1) + " @@");
            diff.addAll(hunkLines);
        }

        return String.join("\n", diff);
    }
}
