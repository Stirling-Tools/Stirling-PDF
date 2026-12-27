package stirling.software.SPDF.pdf.signature;

import java.io.IOException;
import java.text.Bidi;
import java.text.BreakIterator;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType0Font;

import stirling.software.common.util.UnicodeFonts;

/**
 * Writes visible-signature text in any script the bundled Noto fonts cover. Each character is drawn
 * with the first face that has a glyph for it, so a Latin label with a Japanese or Cyrillic name
 * mixes faces within one line. Faces are parsed only when a character needs them and are embedded
 * as subsets. A character no bundled face covers is drawn as {@code ?}: signing must not fail over
 * display text, and the certificate itself is unaffected.
 *
 * <p>Lines are laid out in visual order (Unicode bidi), so Hebrew and Arabic read right to left
 * within a Latin line. Glyphs are not shaped, so Arabic and Indic text is legible letter by letter
 * but not joined. Not thread-safe; use one instance per document.
 */
public final class SignatureTextWriter {

    private static final int REPLACEMENT = '?';

    private record Run(PDType0Font font, String text) {}

    private final UnicodeFonts fonts;

    public SignatureTextWriter(PDDocument document) {
        this.fonts = new UnicodeFonts(document);
    }

    /** Shows {@code text} at the current text position; the caller is inside BT/ET. */
    public void showText(PDPageContentStream stream, String text, float fontSize)
            throws IOException {
        for (Run run : runs(text)) {
            stream.setFont(run.font(), fontSize);
            stream.showText(run.text());
        }
    }

    public float width(String text, float fontSize) throws IOException {
        float units = 0;
        for (Run run : runs(text)) {
            units += run.font().getStringWidth(run.text());
        }
        return units / 1000 * fontSize;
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
        String text = visualOrder(logical);
        List<Run> runs = new ArrayList<>();
        PDType0Font current = null;
        StringBuilder pending = new StringBuilder();
        for (int i = 0; i < text.length(); ) {
            int codePoint = text.codePointAt(i);
            i += Character.charCount(codePoint);
            PDType0Font font = fonts.covering(codePoint).orElse(null);
            if (font == null) {
                font = fonts.primary();
                codePoint = REPLACEMENT;
            }
            if (font != current && !pending.isEmpty()) {
                runs.add(new Run(current, pending.toString()));
                pending.setLength(0);
            }
            current = font;
            pending.appendCodePoint(codePoint);
        }
        if (!pending.isEmpty()) {
            runs.add(new Run(current, pending.toString()));
        }
        return runs;
    }
}
