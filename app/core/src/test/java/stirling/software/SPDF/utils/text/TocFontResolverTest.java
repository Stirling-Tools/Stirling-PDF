package stirling.software.SPDF.utils.text;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.junit.jupiter.api.Test;

import stirling.software.SPDF.utils.text.TocFontResolver.TextRun;

class TocFontResolverTest {

    private static String joined(List<TextRun> runs) {
        StringBuilder text = new StringBuilder();
        for (TextRun run : runs) {
            text.append(run.text());
        }
        return text.toString();
    }

    private static List<TextRun> runs(String text) throws Exception {
        try (PDDocument document = new PDDocument()) {
            return new TocFontResolver(document).toRuns(text);
        }
    }

    private static String fontName(List<TextRun> runs) {
        return runs.getFirst().font().getName();
    }

    @Test
    void usesTheBundledFaceForMalayalamDevanagariAndTibetan() throws Exception {
        List<TextRun> malayalam = runs("മലയാളം");
        List<TextRun> devanagari = runs("हिन्दी");
        List<TextRun> tibetan = runs("བོད");

        assertEquals("മലയാളം", joined(malayalam));
        assertEquals("हिन्दी", joined(devanagari));
        assertEquals("བོད", joined(tibetan));
        assertTrue(fontName(malayalam).contains("NotoSansMalayalam"), fontName(malayalam));
        assertTrue(fontName(devanagari).contains("NotoSansDevanagari"), fontName(devanagari));
        assertTrue(fontName(tibetan).contains("NotoSerifTibetan"), fontName(tibetan));
    }

    @Test
    void preservesVisibleArabicFormatCharacters() throws Exception {
        List<TextRun> runs = runs("\u0627\u06DD\u0600");

        String text = joined(runs);
        assertTrue(text.contains("\u06DD"), text);
        assertTrue(text.contains("\u0600"), text);
        assertFalse(text.contains("?"), text);
        assertTrue(fontName(runs).contains("NotoSansArabic"), fontName(runs));
    }

    @Test
    void dropsVariationSelectorsInsteadOfReplacingThem() throws Exception {
        List<TextRun> runs = runs("葛\uDB40\uDD00");

        assertEquals("葛", joined(runs));
        assertFalse(joined(runs).contains("?"));
    }

    @Test
    void composesDecomposedHangul() throws Exception {
        List<TextRun> decomposed = runs("\u1112\u1161\u11AB");
        List<TextRun> composed = runs("한");

        assertEquals("한", joined(decomposed));
        assertEquals(
                TocFontResolver.width(composed, 10), TocFontResolver.width(decomposed, 10), 0.001f);
        assertTrue(fontName(decomposed).contains("DroidSansFallbackFull"), fontName(decomposed));
    }
}
