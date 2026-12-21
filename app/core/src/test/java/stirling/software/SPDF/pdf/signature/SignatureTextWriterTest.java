package stirling.software.SPDF.pdf.signature;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayOutputStream;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.pdfbox.text.TextPosition;
import org.junit.jupiter.api.Test;

class SignatureTextWriterTest {

    private record Rendered(byte[] pdf, String text, Set<String> faces) {}

    private static Rendered render(String line) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (PDDocument document = new PDDocument()) {
            PDPage page = new PDPage();
            document.addPage(page);
            SignatureTextWriter writer = new SignatureTextWriter(document);
            try (PDPageContentStream stream = new PDPageContentStream(document, page)) {
                stream.beginText();
                stream.newLineAtOffset(50, 700);
                writer.showText(stream, line, 10);
                stream.endText();
            }
            document.save(out);
        }
        byte[] pdf = out.toByteArray();
        try (PDDocument reloaded = Loader.loadPDF(pdf)) {
            PDResources resources = reloaded.getPage(0).getResources();
            Set<String> faces = new TreeSet<>();
            for (COSName name : resources.getFontNames()) {
                String baseName = resources.getFont(name).getName();
                faces.add(baseName.substring(baseName.indexOf('+') + 1));
            }
            return new Rendered(pdf, new PDFTextStripper().getText(reloaded).strip(), faces);
        }
    }

    @Test
    void latinUsesOnlyTheRegularFaceAndStaysSmall() throws Exception {
        Rendered rendered = render("Signed by Anthony Stirling");
        assertEquals("Signed by Anthony Stirling", rendered.text());
        assertEquals(Set.of("NotoSans-Regular"), rendered.faces());
        assertTrue(rendered.pdf().length < 100_000, "length " + rendered.pdf().length);
    }

    @Test
    void cyrillicAndGreekStayInTheRegularFace() throws Exception {
        Rendered rendered = render("Signed by Иван Петров Σωκράτης");
        assertEquals("Signed by Иван Петров Σωκράτης", rendered.text());
        assertEquals(Set.of("NotoSans-Regular"), rendered.faces());
    }

    @Test
    void cjkNameMixesFacesAndEmbedsOnlyASubset() throws Exception {
        Rendered rendered = render("Signed by 山田 太郎");
        assertEquals("Signed by 山田 太郎", rendered.text());
        assertTrue(rendered.faces().contains("NotoSans-Regular"), rendered.faces().toString());
        assertTrue(
                rendered.faces().stream()
                        .anyMatch(face -> face.startsWith("DroidSansFallbackFull")),
                rendered.faces().toString());
        assertTrue(rendered.pdf().length < 500_000, "length " + rendered.pdf().length);
    }

    @Test
    void traditionalChineseUsesThePanCjkFallback() throws Exception {
        Rendered rendered = render("Signed by 龍門");
        assertEquals("Signed by 龍門", rendered.text());
        assertTrue(
                rendered.faces().stream()
                        .anyMatch(face -> face.startsWith("DroidSansFallbackFull")),
                rendered.faces().toString());
    }

    @Test
    void hangulAndArabicUseTheirScriptFaces() throws Exception {
        Rendered rendered = render("홍길동 محمد");
        assertTrue(
                rendered.faces().stream()
                        .anyMatch(face -> face.startsWith("DroidSansFallbackFull")),
                rendered.faces().toString());
        assertTrue(
                rendered.faces().stream().anyMatch(face -> face.startsWith("NotoSansArabic")),
                rendered.faces().toString());
    }

    @Test
    void aCharacterNoFaceCoversIsDrawnAsAQuestionMark() throws Exception {
        Rendered rendered = render("Signed by 😀");
        assertEquals("Signed by ?", rendered.text());
    }

    @Test
    void malayalamDevanagariAndTibetanUseTheirScriptFaces() throws Exception {
        Rendered rendered = render("Signed by മലയാളം हिन्दी བོད");
        assertTrue(rendered.text().contains("മലയാളം"), rendered.text());
        assertTrue(rendered.text().contains("བོད"), rendered.text());
        assertTrue(
                rendered.faces().stream().anyMatch(face -> face.startsWith("NotoSansMalayalam")),
                rendered.faces().toString());
        assertTrue(
                rendered.faces().stream().anyMatch(face -> face.startsWith("NotoSansDevanagari")),
                rendered.faces().toString());
        assertTrue(
                rendered.faces().stream().anyMatch(face -> face.startsWith("NotoSerifTibetan")),
                rendered.faces().toString());
    }

    @Test
    void variationSelectorsAreIgnored() throws Exception {
        Rendered rendered = render("葛\uDB40\uDD00");
        assertEquals("葛", rendered.text());
        try (PDDocument document = new PDDocument()) {
            SignatureTextWriter strict = new SignatureTextWriter(document, true);
            assertEquals(strict.width("葛", 10), strict.width("葛\uDB40\uDD00", 10), 0.001f);
        }
    }

    @Test
    void visibleArabicFormatCharactersArePreservedInStrictMode() throws Exception {
        Rendered rendered = render("\u0627\u06DD\u0600");
        assertEquals("\u0627\u06DD\u0600", rendered.text());
        assertTrue(
                rendered.faces().stream().anyMatch(face -> face.startsWith("NotoSansArabic")),
                rendered.faces().toString());
        try (PDDocument document = new PDDocument()) {
            SignatureTextWriter strict = new SignatureTextWriter(document, true);
            assertTrue(strict.width("\u0627\u06DD\u0600", 10) > 0);
        }
    }

    @Test
    void decomposedHangulComposesToPrecomposed() throws Exception {
        try (PDDocument document = new PDDocument()) {
            SignatureTextWriter writer = new SignatureTextWriter(document);
            assertEquals(writer.width("한", 10), writer.width("\u1112\u1161\u11AB", 10), 0.001f);
        }
        Rendered rendered = render("\u1112\u1161\u11AB");
        assertEquals("한", rendered.text());
    }

    @Test
    void lineHeightFollowsTheFacesDrawingTheLines() throws Exception {
        try (PDDocument document = new PDDocument()) {
            SignatureTextWriter writer = new SignatureTextWriter(document);
            assertEquals(13.620f, writer.lineHeight(List.of("Signed by Ada"), 10), 0.01);
            assertEquals(14.492f, writer.lineHeight(List.of("日本語"), 10), 0.01);
            assertEquals(13.721f, writer.lineHeight(List.of("กู"), 10), 0.01);
            assertEquals(14.532f, writer.lineHeight(List.of("Ada", "日本語"), 10), 0.01);
        }
    }

    @Test
    void lineHeightBoundsInkOutsideFaceMetricsAcrossMixedLines() throws Exception {
        try (PDDocument document = new PDDocument()) {
            SignatureTextWriter writer = new SignatureTextWriter(document);
            // U+0944 uses Noto Sans Devanagari, whose -0.408 em hhea descender
            // is deeper than its -0.393 em glyph ink; U+0E4C's glyph yMax is
            // 1.1157 em in the Thai face. The baselines must clear both.
            assertEquals(30.484f, writer.lineHeight(List.of("\u0944", "\u0E01\u0E4C"), 20), 0.02);
            assertTrue(
                    writer.lineHeight(List.of("\u0944"), 20) >= (0.408f + 0.393f) * 20,
                    "single-face line must still clear its own descender ink");
        }
    }

    @Test
    void strictWriterRejectsCharactersNoFaceCovers() throws Exception {
        try (PDDocument document = new PDDocument()) {
            SignatureTextWriter writer = new SignatureTextWriter(document, true);
            IllegalArgumentException error =
                    assertThrows(
                            IllegalArgumentException.class,
                            () -> writer.width("Signed by \uD83D\uDE00", 10));
            assertTrue(error.getMessage().contains("U+1F600"), error.getMessage());
        }
    }

    @Test
    void rightToLeftTextIsLaidOutInVisualOrder() {
        assertEquals(
                "Signed by \u05DD\u05D5\u05DC\u05E9",
                SignatureTextWriter.visualOrder("Signed by \u05E9\u05DC\u05D5\u05DD"));
        assertEquals(
                "Ada \u05D9\u05D3\u05D9 \u05DC\u05E2 \u05DD\u05EA\u05D7\u05E0",
                SignatureTextWriter.visualOrder(
                        "\u05E0\u05D7\u05EA\u05DD \u05E2\u05DC \u05D9\u05D3\u05D9 Ada"));
        assertEquals("Signed by Ada", SignatureTextWriter.visualOrder("Signed by Ada"));
    }

    @Test
    void bracketsInRightToLeftTextStillFaceTheirContents() {
        assertEquals(
                "(\u05DD\u05D5\u05DC\u05E9)",
                SignatureTextWriter.visualOrder("(\u05E9\u05DC\u05D5\u05DD)"));
    }

    @Test
    void aHebrewNameIsDrawnRightToLeftAfterALatinLabel() throws Exception {
        Rendered rendered = render("Signed by \u05DE\u05E9\u05D4 2024");
        Map<String, Float> x = new HashMap<>();
        PDFTextStripper positions =
                new PDFTextStripper() {
                    @Override
                    protected void writeString(String text, List<TextPosition> glyphs) {
                        for (TextPosition glyph : glyphs) {
                            x.putIfAbsent(glyph.getUnicode(), glyph.getXDirAdj());
                        }
                    }
                };
        try (PDDocument reloaded = Loader.loadPDF(rendered.pdf())) {
            positions.getText(reloaded);
        }
        float label = x.get("S");
        float first = x.get("\u05DE");
        float last = x.get("\u05D4");
        assertTrue(label < last && last < first, x.toString());
        assertTrue(x.get("2") < x.get("0") && x.get("0") < x.get("4"), x.toString());
    }

    @Test
    void visualOrderLeavesLeftToRightTextAlone() {
        assertEquals("Signed by Anna", SignatureTextWriter.visualOrder("Signed by Anna"));
        assertEquals(
                "Signed by \u05D4\u05E9\u05DE",
                SignatureTextWriter.visualOrder("Signed by \u05DE\u05E9\u05D4"));
    }
}
