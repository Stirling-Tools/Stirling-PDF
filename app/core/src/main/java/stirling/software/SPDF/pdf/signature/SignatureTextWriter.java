package stirling.software.SPDF.pdf.signature;

import java.io.IOException;
import java.io.InputStream;
import java.text.Bidi;
import java.text.BreakIterator;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import org.apache.fontbox.ttf.CmapLookup;
import org.apache.fontbox.ttf.GlyphData;
import org.apache.fontbox.ttf.GlyphTable;
import org.apache.fontbox.ttf.TTFParser;
import org.apache.fontbox.ttf.TrueTypeFont;
import org.apache.pdfbox.io.RandomAccessReadBuffer;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType0Font;
import org.springframework.core.io.ClassPathResource;

import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.utils.text.UnicodeIgnorables;

/**
 * Writes visible-signature text in any script the bundled fallback fonts cover. Each character is
 * drawn with the first face that has a glyph for it, so a Latin label with a Japanese or Cyrillic
 * name mixes faces within one line. Faces are parsed only when a character needs them and are
 * embedded as subsets. By default a character no bundled face covers is drawn as {@code ?}: signing
 * must not fail over display text, and the certificate itself is unaffected. A strict writer
 * rejects such text instead, for callers that must not substitute visible labels.
 *
 * <p>Lines are normalized to NFC and laid out in visual order (Unicode bidi), so Hebrew and Arabic
 * read right to left within a Latin line. Default-ignorable controls and variation selectors are
 * dropped rather than turned into {@code ?}. Glyphs are not shaped, so Arabic and Indic text is
 * legible letter by letter but not joined. Not thread-safe; use one instance per document.
 */
@Slf4j
public final class SignatureTextWriter {

    private static final List<String> FACES =
            List.of(
                    "static/fonts/NotoSans-Regular.ttf",
                    "static/fonts/DroidSansFallbackFull.ttf",
                    "static/fonts/NotoSansArabic-Regular.ttf",
                    "static/fonts/NotoSansHebrew-Regular.ttf",
                    "static/fonts/NotoSansThai-Regular.ttf",
                    "static/fonts/NotoSansDevanagari-Regular.ttf",
                    "static/fonts/NotoSansMalayalam-Regular.ttf",
                    "static/fonts/NotoSerifTibetan-Regular.ttf");

    private static final int REPLACEMENT = '?';

    private static final class Face {
        private final TrueTypeFont ttf;
        private final CmapLookup cmap;
        private final int unitsPerEm;
        private final float ascent;
        private final float descent;
        private final Map<Integer, int[]> glyphY = new HashMap<>();
        private GlyphTable glyphTable;
        private PDType0Font font;

        Face(TrueTypeFont ttf) throws IOException {
            this.ttf = ttf;
            this.cmap = ttf.getUnicodeCmapLookup();
            this.unitsPerEm = ttf.getUnitsPerEm();
            var header = ttf.getHorizontalHeader();
            this.ascent = header.getAscender() / (float) unitsPerEm;
            this.descent = -header.getDescender() / (float) unitsPerEm;
        }

        boolean covers(int codePoint) {
            return cmap.getGlyphId(codePoint) != 0;
        }

        PDType0Font font(PDDocument document) throws IOException {
            if (font == null) {
                font = PDType0Font.load(document, ttf, true);
            }
            return font;
        }

        /**
         * Adds the vertical ink bounds of {@code text} to {@code target}: {@code target[0]} is the
         * largest height above the baseline, {@code target[1]} the largest depth below it, in em.
         * Glyph outlines can extend past hhea ascender/descender (Noto Sans' Devanagari vowel signs
         * do), so line spacing must include them, not just the face envelope.
         */
        void addInkBounds(String text, float[] target) throws IOException {
            for (int i = 0; i < text.length(); ) {
                int codePoint = text.codePointAt(i);
                i += Character.charCount(codePoint);
                int[] y = glyphYBounds(codePoint);
                target[0] = Math.max(target[0], y[1] / (float) unitsPerEm);
                target[1] = Math.max(target[1], -y[0] / (float) unitsPerEm);
            }
        }

        private int[] glyphYBounds(int codePoint) throws IOException {
            int[] cached = glyphY.get(codePoint);
            if (cached != null) {
                return cached;
            }
            int gid = cmap.getGlyphId(codePoint);
            int[] bounds = {0, 0};
            if (gid != 0) {
                if (glyphTable == null) {
                    glyphTable = ttf.getGlyph();
                }
                GlyphData glyph = glyphTable.getGlyph(gid);
                if (glyph != null) {
                    bounds[0] = glyph.getYMinimum();
                    bounds[1] = glyph.getYMaximum();
                }
            }
            glyphY.put(codePoint, bounds);
            return bounds;
        }
    }

    private record Run(Face face, String text) {}

    private final PDDocument document;
    private final boolean strict;
    private final Face[] faces = new Face[FACES.size()];
    private final boolean[] unavailable = new boolean[FACES.size()];

    public SignatureTextWriter(PDDocument document) {
        this(document, false);
    }

    /** When {@code strict}, text with a character no bundled face covers is rejected. */
    public SignatureTextWriter(PDDocument document, boolean strict) {
        this.document = document;
        this.strict = strict;
    }

    /** Shows {@code text} at the current text position; the caller is inside BT/ET. */
    public void showText(PDPageContentStream stream, String text, float fontSize)
            throws IOException {
        for (Run run : runs(text)) {
            stream.setFont(run.face().font(document), fontSize);
            stream.showText(run.text());
        }
    }

    public float width(String text, float fontSize) throws IOException {
        float units = 0;
        for (Run run : runs(text)) {
            units += run.face().font(document).getStringWidth(run.text());
        }
        return units / 1000 * fontSize;
    }

    /**
     * Baseline-to-baseline distance in points for {@code lines}: the union of the faces' ascent and
     * descent envelopes and the actual glyph ink each line draws, so mixed faces cannot overlap
     * even when one face's outlines reach past its hhea metrics.
     */
    public float lineHeight(List<String> lines, float fontSize) throws IOException {
        float ascent = 0f;
        float descent = 0f;
        for (String line : lines) {
            for (Run run : runs(line)) {
                Face face = run.face();
                float[] ink = {0f, 0f};
                face.addInkBounds(run.text(), ink);
                ascent = Math.max(ascent, Math.max(face.ascent, ink[0]));
                descent = Math.max(descent, Math.max(face.descent, ink[1]));
            }
        }
        if (ascent == 0f && descent == 0f) {
            Face primary = face(0);
            ascent = primary.ascent;
            descent = primary.descent;
        }
        return (ascent + descent) * fontSize;
    }

    static String visualOrder(String text) {
        char[] chars = text.toCharArray();
        if (!Bidi.requiresBidi(chars, 0, chars.length)) {
            return text;
        }
        Bidi bidi = new Bidi(text, Bidi.DIRECTION_DEFAULT_LEFT_TO_RIGHT);
        int count = bidi.getRunCount();
        byte[] levels = new byte[count];
        String[] runs = new String[count];
        for (int i = 0; i < count; i++) {
            levels[i] = (byte) bidi.getRunLevel(i);
            String run = text.substring(bidi.getRunStart(i), bidi.getRunLimit(i));
            runs[i] = (levels[i] & 1) == 1 ? mirrored(reverseClusters(run)) : run;
        }
        Bidi.reorderVisually(levels, 0, runs, 0, count);
        return String.join("", runs);
    }

    private static String reverseClusters(String run) {
        BreakIterator clusters = BreakIterator.getCharacterInstance();
        clusters.setText(run);
        StringBuilder reversed = new StringBuilder(run.length());
        int end = clusters.last();
        for (int start = clusters.previous();
                start != BreakIterator.DONE;
                end = start, start = clusters.previous()) {
            reversed.append(run, start, end);
        }
        return reversed.toString();
    }

    // Unicode BidiMirroring pairs for the brackets and quotes a signer is likely to type: a
    // reversed right-to-left run must show each one facing the other way (UAX #9 rule L4).
    private static final Map<Integer, Integer> MIRRORS =
            mirrorPairs("()<>[]{}«»‹›⁅⁆⁽⁾₍₎≤≥〈〉《》「」『』【】");

    private static Map<Integer, Integer> mirrorPairs(String pairs) {
        Map<Integer, Integer> mirrors = new HashMap<>();
        int[] codePoints = pairs.codePoints().toArray();
        for (int index = 0; index + 1 < codePoints.length; index += 2) {
            mirrors.put(codePoints[index], codePoints[index + 1]);
            mirrors.put(codePoints[index + 1], codePoints[index]);
        }
        return Map.copyOf(mirrors);
    }

    private static String mirrored(String text) {
        StringBuilder out = new StringBuilder(text.length());
        text.codePoints()
                .forEach(
                        codePoint ->
                                out.appendCodePoint(MIRRORS.getOrDefault(codePoint, codePoint)));
        return out.toString();
    }

    private List<Run> runs(String logical) throws IOException {
        String text =
                visualOrder(
                        Normalizer.normalize(logical == null ? "" : logical, Normalizer.Form.NFC));
        List<Run> runs = new ArrayList<>();
        Face current = null;
        StringBuilder pending = new StringBuilder();
        BreakIterator clusters = BreakIterator.getCharacterInstance(Locale.ROOT);
        clusters.setText(text);
        int start = clusters.first();
        while (start != BreakIterator.DONE) {
            int end = clusters.next();
            if (end == BreakIterator.DONE) {
                break;
            }
            String cluster = stripIgnorable(text.substring(start, end));
            start = end;
            if (cluster.isEmpty()) {
                continue;
            }
            Face clusterFace = faceForCluster(cluster, current);
            if (clusterFace != null) {
                if (clusterFace != current && !pending.isEmpty()) {
                    runs.add(new Run(current, pending.toString()));
                    pending.setLength(0);
                }
                current = clusterFace;
                pending.append(cluster);
                continue;
            }
            for (int i = 0; i < cluster.length(); ) {
                int codePoint = cluster.codePointAt(i);
                i += Character.charCount(codePoint);
                Face face = faceFor(codePoint);
                if (face == null) {
                    if (strict) {
                        throw new IllegalArgumentException(
                                "Text contains a character no bundled font can draw: U+"
                                        + Integer.toHexString(codePoint).toUpperCase(Locale.ROOT));
                    }
                    face = face(0);
                    codePoint = REPLACEMENT;
                }
                if (face != current && !pending.isEmpty()) {
                    runs.add(new Run(current, pending.toString()));
                    pending.setLength(0);
                }
                current = face;
                pending.appendCodePoint(codePoint);
            }
        }
        if (!pending.isEmpty()) {
            runs.add(new Run(current, pending.toString()));
        }
        return runs;
    }

    private Face faceForCluster(String cluster, Face current) throws IOException {
        boolean neutral = true;
        int preferred = -1;
        for (int i = 0; i < cluster.length(); ) {
            int codePoint = cluster.codePointAt(i);
            i += Character.charCount(codePoint);
            Character.UnicodeScript script = Character.UnicodeScript.of(codePoint);
            if (script != Character.UnicodeScript.COMMON
                    && script != Character.UnicodeScript.INHERITED) {
                neutral = false;
                if (preferred < 0) {
                    preferred = scriptFaceIndex(script);
                }
            }
        }
        if (neutral && current != null && coversAll(current, cluster)) {
            return current;
        }
        if (preferred >= 0) {
            Face face = face(preferred);
            if (face != null && coversAll(face, cluster)) {
                return face;
            }
        }
        for (int index = 0; index < FACES.size(); index++) {
            Face face = face(index);
            if (face != null && coversAll(face, cluster)) {
                return face;
            }
        }
        return null;
    }

    private static boolean coversAll(Face face, String cluster) {
        for (int i = 0; i < cluster.length(); ) {
            int codePoint = cluster.codePointAt(i);
            i += Character.charCount(codePoint);
            if (!face.covers(codePoint)) {
                return false;
            }
        }
        return true;
    }

    private static int scriptFaceIndex(Character.UnicodeScript script) {
        return switch (script) {
            case HAN, HIRAGANA, KATAKANA, HANGUL, BOPOMOFO -> 1;
            case ARABIC -> 2;
            case HEBREW -> 3;
            case THAI -> 4;
            case DEVANAGARI -> 5;
            case MALAYALAM -> 6;
            case TIBETAN -> 7;
            default -> -1;
        };
    }

    private static String stripIgnorable(String text) {
        StringBuilder out = new StringBuilder(text.length());
        for (int i = 0; i < text.length(); ) {
            int codePoint = text.codePointAt(i);
            i += Character.charCount(codePoint);
            if (!isIgnorable(codePoint)) {
                out.appendCodePoint(codePoint);
            }
        }
        return out.toString();
    }

    private static boolean isIgnorable(int codePoint) {
        return UnicodeIgnorables.isDefaultIgnorable(codePoint);
    }

    private Face faceFor(int codePoint) throws IOException {
        for (int index = 0; index < FACES.size(); index++) {
            Face face = face(index);
            if (face != null && face.covers(codePoint)) {
                return face;
            }
        }
        return null;
    }

    /** The face at {@code index}, or null when it cannot be read; the primary face must load. */
    private Face face(int index) throws IOException {
        if (faces[index] == null && !unavailable[index]) {
            try {
                faces[index] = load(FACES.get(index));
            } catch (IOException e) {
                if (index == 0) {
                    throw e;
                }
                log.warn("Signature font {} unavailable: {}", FACES.get(index), e.getMessage());
                unavailable[index] = true;
            }
        }
        return faces[index];
    }

    private Face load(String resource) throws IOException {
        TrueTypeFont ttf;
        try (InputStream in = new ClassPathResource(resource).getInputStream()) {
            ttf = new TTFParser().parse(new RandomAccessReadBuffer(in));
        }
        document.registerTrueTypeFontForClosing(ttf);
        return new Face(ttf);
    }
}
