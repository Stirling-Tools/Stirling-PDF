package stirling.software.proprietary.pdf;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDDocumentOutline;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDOutlineItem;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import stirling.software.common.pdf.MarkdownBlock;
import stirling.software.common.pdf.MarkdownBlocks;
import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.doc.ActionType;
import stirling.software.jpdfium.doc.Bookmark;

class HeadingHierarchyRecovererTest {

    @TempDir Path tmp;

    private static final HeadingDetector.Style BODY_BOLD =
            new HeadingDetector.Style(1.2f, true, false, false);

    private static HeadingHierarchyRecoverer.HeadingCandidate heading(
            String text, int page, int rawLevel, HeadingDetector.Style style) {
        return new HeadingHierarchyRecoverer.HeadingCandidate(text, page, rawLevel, style);
    }

    private static Bookmark bookmark(String title, int page, Bookmark... children) {
        return new Bookmark(
                title,
                page <= 0 ? -1 : page - 1,
                List.of(children),
                page <= 0 ? ActionType.UNSUPPORTED : ActionType.GOTO,
                Optional.empty(),
                Optional.empty());
    }

    private static List<Integer> levelsOf(List<MarkdownBlock> blocks) {
        List<Integer> levels = new ArrayList<>();
        for (MarkdownBlock block : blocks) {
            int level = MarkdownBlocks.headingLevel(block.markdown());
            if (level > 0) {
                levels.add(level);
            }
        }
        return levels;
    }

    @Test
    void numberingRanksPartChapterArabicDottedAlphaAndRoman() {
        List<HeadingHierarchyRecoverer.HeadingCandidate> headings =
                List.of(
                        heading("Part I Foundations", 1, 3, BODY_BOLD),
                        heading("Chapter 1 Beginnings", 1, 3, BODY_BOLD),
                        heading("1. Overview", 1, 3, BODY_BOLD),
                        heading("1.1 Scope", 1, 3, BODY_BOLD),
                        heading("(a) Detail", 1, 3, BODY_BOLD),
                        heading("(i) Note", 1, 3, BODY_BOLD));

        int[] levels =
                HeadingHierarchyRecoverer.assignLevels(
                        headings, List.of(), HeadingHierarchyRecoverer.DEFAULT_MAX_LEVEL);

        assertEquals(List.of(1, 2, 3, 4, 5, 6), asList(levels));
    }

    @Test
    void numberingParserSupportsKeywordsNumeralsAndCustomKeywords() {
        assertEquals(1, HeadingNumbering.parse("PART I Foundations").rank());
        assertEquals(2, HeadingNumbering.parse("Chapter 1").rank());
        assertEquals(3, HeadingNumbering.parse("Section 2 Scope").rank());
        assertEquals(3, HeadingNumbering.parse("Article 4 Scope").rank());
        assertEquals(1, HeadingNumbering.parse("Division A").rank());
        assertEquals(3, HeadingNumbering.parse("1. Overview").rank());
        assertEquals(4, HeadingNumbering.parse("1.1 Scope").rank());
        assertEquals(5, HeadingNumbering.parse("(a) Detail").rank());
        assertEquals(6, HeadingNumbering.parse("(iv) Detail").rank());
        assertEquals(2, HeadingNumbering.parse("Kapitel 2").rank());
        assertEquals(3, HeadingNumbering.parse("Secção 2").rank());
        assertEquals(
                1,
                HeadingNumbering.parse("Book 1", Map.of("book", 1)).rank(),
                "custom keywords map onto the caller's rank");
        assertEquals("Scope", HeadingNumbering.strip("Chapter 1: Scope"), "numbering is stripped");
    }

    @Test
    void unnumberedHeadingsFallBackToRelativeStyleLevels() {
        HeadingDetector.Style large = new HeadingDetector.Style(2.0f, true, false, false);
        HeadingDetector.Style medium = new HeadingDetector.Style(1.4f, true, false, false);
        HeadingDetector.Style small = new HeadingDetector.Style(1.0f, true, false, false);
        List<HeadingHierarchyRecoverer.HeadingCandidate> headings =
                List.of(
                        heading("Big Title", 1, 1, large),
                        heading("Middle Section", 1, 2, medium),
                        heading("Small Section", 1, 3, small));

        int[] levels = HeadingHierarchyRecoverer.assignLevels(headings, List.of(), 6);

        assertEquals(List.of(1, 2, 3), asList(levels));
    }

    @Test
    void unnumberedHeadingsArePlacedRelativeToNumberedLevels() {
        HeadingDetector.Style title = new HeadingDetector.Style(2.0f, true, false, false);
        HeadingDetector.Style bodyHeading = new HeadingDetector.Style(1.1f, true, false, false);
        List<HeadingHierarchyRecoverer.HeadingCandidate> headings =
                List.of(
                        heading("Report Title", 1, 1, title),
                        heading("1. Introduction", 1, 3, bodyHeading),
                        heading("1.1 Background", 1, 3, bodyHeading));

        int[] levels = HeadingHierarchyRecoverer.assignLevels(headings, List.of(), 6);

        assertEquals(List.of(1, 2, 3), asList(levels));
    }

    @Test
    void headingsWithoutNumberingKeepASafeTopLevelDefault() {
        List<HeadingHierarchyRecoverer.HeadingCandidate> headings =
                List.of(
                        heading("Abstract", 1, 3, BODY_BOLD),
                        heading("Acknowledgements", 1, 3, BODY_BOLD));

        int[] levels = HeadingHierarchyRecoverer.assignLevels(headings, List.of(), 6);

        assertEquals(List.of(1, 1), asList(levels));
    }

    @Test
    void bookmarksMatchByNormalizedTitleAndPageAndRespectOutlineDepth() {
        List<HeadingHierarchyRecoverer.HeadingCandidate> headings =
                List.of(
                        heading("INTRODUCTION", 1, 3, BODY_BOLD),
                        heading("1. Methods and Materials", 2, 3, BODY_BOLD),
                        heading("Conclusions", 3, 3, BODY_BOLD));
        List<Bookmark> bookmarks =
                List.of(
                        bookmark("Introduction", 1, bookmark("Methods and Materials", 2)),
                        bookmark("Conclusions", 3));

        int[] levels = HeadingHierarchyRecoverer.assignLevels(headings, bookmarks, 6);

        assertEquals(List.of(1, 2, 1), asList(levels));
    }

    @Test
    void bookmarkWithDifferentPageDoesNotOverrideRecoveredLevel() {
        HeadingDetector.Style strong = new HeadingDetector.Style(2.0f, true, false, false);
        HeadingDetector.Style weaker = new HeadingDetector.Style(1.2f, true, false, false);
        List<HeadingHierarchyRecoverer.HeadingCandidate> headings =
                List.of(heading("Introduction", 1, 1, strong), heading("Results", 3, 3, weaker));
        List<Bookmark> bookmarks = List.of(bookmark("Introduction", 1), bookmark("Results", 4));

        int[] levels = HeadingHierarchyRecoverer.assignLevels(headings, bookmarks, 6);

        assertEquals(
                List.of(1, 2),
                asList(levels),
                "a bookmark on another page must not match; style fallback gives level 2");
    }

    @Test
    void fuzzyBookmarkMatchIsConservative() {
        List<HeadingHierarchyRecoverer.HeadingCandidate> headings =
                List.of(
                        heading("Conclusion", 1, 3, BODY_BOLD),
                        heading("Appendix", 1, 3, BODY_BOLD));
        List<Bookmark> bookmarks =
                List.of(
                        bookmark("Conclusions", 1),
                        bookmark("Appendix", 1, bookmark("Appendix", 1)));

        int[] levels = HeadingHierarchyRecoverer.assignLevels(headings, bookmarks, 6);

        assertEquals(
                List.of(1, 1),
                asList(levels),
                "near spelling matches while an unrelated duplicate outline point is not used");
    }

    @Test
    void levelsAreCappedAtSixAndAtConfiguredMaximum() {
        List<HeadingHierarchyRecoverer.HeadingCandidate> six =
                List.of(
                        heading("Part I Foundations", 1, 3, BODY_BOLD),
                        heading("Chapter 1 Beginnings", 1, 3, BODY_BOLD),
                        heading("1. Overview", 1, 3, BODY_BOLD),
                        heading("1.1 Scope", 1, 3, BODY_BOLD),
                        heading("1.1.1 Detail", 1, 3, BODY_BOLD),
                        heading("(i) Note", 1, 3, BODY_BOLD),
                        heading(
                                "Deepest",
                                1,
                                3,
                                new HeadingDetector.Style(0.8f, false, false, false)));

        assertEquals(
                List.of(1, 2, 3, 4, 4, 4, 4),
                asList(HeadingHierarchyRecoverer.assignLevels(six, List.of(), 4)));

        List<HeadingHierarchyRecoverer.HeadingCandidate> deepOutline =
                List.of(heading("Deep bookmark", 1, 3, BODY_BOLD));
        Bookmark cursor = bookmark("Deep bookmark", 1);
        for (int i = 0; i < 8; i++) {
            cursor = bookmark("Level " + i, 1, cursor);
        }
        int[] levels =
                HeadingHierarchyRecoverer.assignLevels(
                        deepOutline, List.of(cursor), HeadingHierarchyRecoverer.DEFAULT_MAX_LEVEL);
        assertTrue(levels[0] <= 6, "outline depth must respect the Markdown level cap");
        assertEquals(6, levels[0]);
    }

    @Test
    void nonHeadingContentIsCarriedThroughExactly() {
        List<Element> elements =
                List.of(
                        new Element("Plain paragraph with | pipes and *stars*", 1, 1),
                        new Element("### Heading", 1, 1, BODY_BOLD),
                        new Element("Another paragraph", 2, 2));

        List<MarkdownBlock> blocks = HeadingHierarchyRecoverer.recover(elements, List.of(), 6);

        assertEquals("Plain paragraph with | pipes and *stars*", blocks.get(0).markdown());
        assertEquals("# Heading", blocks.get(1).markdown());
        assertEquals("Another paragraph", blocks.get(2).markdown());
    }

    @Test
    void converterUsesNumberingHierarchyAndHeadingPaths() throws IOException {
        Path pdf = numberedHeadingsPdf();

        List<MarkdownBlock> blocks;
        try (PdfDocument doc = PdfDocument.open(pdf)) {
            blocks = new AdvancedPdfMarkdownConverter().extractBlocks(doc);
        }

        assertEquals(
                List.of(
                        "Part I Foundations",
                        "Chapter 1 Beginnings",
                        "1. Overview",
                        "1.1 Scope",
                        "(a) Detail",
                        "(i) Note"),
                headingTexts(blocks));
        assertEquals(List.of(1, 2, 3, 4, 5, 6), levelsOf(blocks));

        int noteIndex = indexOfHeading(blocks, "#".repeat(6) + " (i) Note");
        assertEquals(
                List.of(
                        "Part I Foundations",
                        "Chapter 1 Beginnings",
                        "1. Overview",
                        "1.1 Scope",
                        "(a) Detail",
                        "(i) Note"),
                blocks.get(noteIndex).headingPath(),
                "heading paths follow the recovered six-level hierarchy");
    }

    @Test
    void converterUsesOutlineHierarchyWhenHeadingsShareOneStyle() throws IOException {
        Path pdf = outlinedHeadingsPdf();

        List<MarkdownBlock> blocks;
        try (PdfDocument doc = PdfDocument.open(pdf)) {
            blocks = new AdvancedPdfMarkdownConverter().extractBlocks(doc);
        }

        assertEquals(
                List.of("Chapter 1", "1.1 Scope", "Chapter 2", "2.1 Plan"), headingTexts(blocks));
        assertEquals(
                List.of(1, 2, 1, 2),
                levelsOf(blocks),
                "bookmark depth distinguishes a child heading that style alone flattened");
        int scopeIndex = indexOfHeading(blocks, "## 1.1 Scope");
        assertEquals(List.of("Chapter 1", "1.1 Scope"), blocks.get(scopeIndex).headingPath());
        assertEquals(
                List.of("Chapter 2", "2.1 Plan"),
                blocks.get(indexOfHeading(blocks, "## 2.1 Plan")).headingPath());
    }

    private static List<Integer> asList(int[] values) {
        List<Integer> out = new ArrayList<>(values.length);
        for (int value : values) {
            out.add(value);
        }
        return out;
    }

    private static List<String> headingTexts(List<MarkdownBlock> blocks) {
        List<String> texts = new ArrayList<>();
        for (MarkdownBlock block : blocks) {
            int level = MarkdownBlocks.headingLevel(block.markdown());
            if (level > 0) {
                texts.add(MarkdownBlocks.unescape(block.markdown().substring(level + 1)).strip());
            }
        }
        return texts;
    }

    private static int indexOfHeading(List<MarkdownBlock> blocks, String prefix) {
        for (int i = 0; i < blocks.size(); i++) {
            if (MarkdownBlocks.unescape(blocks.get(i).markdown()).startsWith(prefix)) {
                return i;
            }
        }
        throw new AssertionError("No block starting with '" + prefix + "'");
    }

    /** Six equally-styled headings whose only hierarchy is their numbering. */
    private Path numberedHeadingsPdf() throws IOException {
        Path pdfPath = tmp.resolve("numbered-headings.pdf");
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage(PDRectangle.LETTER);
            doc.addPage(page);
            PDType1Font body = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
            PDType1Font bold = new PDType1Font(Standard14Fonts.FontName.HELVETICA_BOLD);
            try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
                float y = 730f;
                y = writeHeading(cs, bold, "Part I Foundations", y);
                y = writeBody(cs, body, y);
                y = writeHeading(cs, bold, "Chapter 1 Beginnings", y);
                y = writeBody(cs, body, y);
                y = writeHeading(cs, bold, "1. Overview", y);
                y = writeBody(cs, body, y);
                y = writeHeading(cs, bold, "1.1 Scope", y);
                y = writeBody(cs, body, y);
                y = writeHeading(cs, bold, "(a) Detail", y);
                y = writeBody(cs, body, y);
                writeHeading(cs, bold, "(i) Note", y);
            }
            doc.save(pdfPath.toFile());
        }
        return pdfPath;
    }

    /** Four equally-styled headings whose hierarchy is carried only by the PDF outline. */
    private Path outlinedHeadingsPdf() throws IOException {
        Path pdfPath = tmp.resolve("outlined-headings.pdf");
        try (PDDocument doc = new PDDocument()) {
            PDPage page1 = new PDPage(PDRectangle.LETTER);
            PDPage page2 = new PDPage(PDRectangle.LETTER);
            doc.addPage(page1);
            doc.addPage(page2);
            PDType1Font body = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
            PDType1Font bold = new PDType1Font(Standard14Fonts.FontName.HELVETICA_BOLD);
            try (PDPageContentStream cs = new PDPageContentStream(doc, page1)) {
                float y = writeHeading(cs, bold, "Chapter 1", 720f);
                y = writeBody(cs, body, y);
                y = writeHeading(cs, bold, "1.1 Scope", y);
                writeBody(cs, body, y);
            }
            try (PDPageContentStream cs = new PDPageContentStream(doc, page2)) {
                float y = writeHeading(cs, bold, "Chapter 2", 720f);
                y = writeBody(cs, body, y);
                y = writeHeading(cs, bold, "2.1 Plan", y);
                writeBody(cs, body, y);
            }
            PDDocumentOutline outline = new PDDocumentOutline();
            doc.getDocumentCatalog().setDocumentOutline(outline);
            PDOutlineItem chapter1 = new PDOutlineItem();
            chapter1.setTitle("Chapter 1");
            chapter1.setDestination(page1);
            outline.addLast(chapter1);
            PDOutlineItem scope = new PDOutlineItem();
            scope.setTitle("1.1 Scope");
            scope.setDestination(page1);
            chapter1.addLast(scope);
            PDOutlineItem chapter2 = new PDOutlineItem();
            chapter2.setTitle("Chapter 2");
            chapter2.setDestination(page2);
            outline.addLast(chapter2);
            PDOutlineItem plan = new PDOutlineItem();
            plan.setTitle("2.1 Plan");
            plan.setDestination(page2);
            chapter2.addLast(plan);
            doc.save(pdfPath.toFile());
        }
        return pdfPath;
    }

    private static float writeHeading(
            PDPageContentStream cs, PDType1Font font, String text, float y) throws IOException {
        cs.beginText();
        cs.setFont(font, 12f);
        cs.newLineAtOffset(72f, y);
        cs.showText(text);
        cs.endText();
        return y - 34f;
    }

    private static float writeBody(PDPageContentStream cs, PDType1Font font, float y)
            throws IOException {
        String text = "Normal body text keeps the document's median size and face anchored here.";
        cs.beginText();
        cs.setFont(font, 11f);
        cs.newLineAtOffset(72f, y);
        cs.showText(text);
        cs.endText();
        return y - 48f;
    }
}
