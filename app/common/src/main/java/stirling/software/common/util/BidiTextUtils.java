package stirling.software.common.util;

import java.text.Bidi;
import java.text.BreakIterator;
import java.util.HashMap;
import java.util.Map;

/**
 * Reorders logical Unicode text into left-to-right visual order using the Unicode Bidirectional
 * Algorithm (UAX #9), for PDF text drawing paths that emit glyphs left to right without a bidi
 * layout engine.
 */
public final class BidiTextUtils {

    // Unicode BidiMirroring pairs for common brackets and quotes: a reversed right-to-left run must
    // show each one facing the other way (UAX #9 rule L4).
    private static final Map<Integer, Integer> MIRRORS =
            mirrorPairs("()<>[]{}«»‹›⁅⁆⁽⁾₍₎≤≥〈〉《》「」『』【】");

    private BidiTextUtils() {}

    /**
     * Reorders a single line of logical text into visual left-to-right order. Returns {@code text}
     * unchanged when no bidirectional reordering is needed.
     */
    public static String visualOrder(String text) {
        if (text == null || text.isEmpty()) {
            return text;
        }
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

    /**
     * Reorders each line of {@code text} independently into visual left-to-right order while
     * preserving original line terminators ({@code \r\n}, {@code \n}, {@code \r}).
     */
    public static String visualOrderLines(String text) {
        if (text == null || text.isEmpty()) {
            return text;
        }
        char[] chars = text.toCharArray();
        if (!Bidi.requiresBidi(chars, 0, chars.length)) {
            return text;
        }
        StringBuilder out = new StringBuilder(text.length());
        int lineStart = 0;
        int len = text.length();
        for (int i = 0; i < len; i++) {
            char c = text.charAt(i);
            if (c == '\r' || c == '\n') {
                out.append(visualOrder(text.substring(lineStart, i)));
                out.append(c);
                if (c == '\r' && i + 1 < len && text.charAt(i + 1) == '\n') {
                    out.append('\n');
                    i++;
                }
                lineStart = i + 1;
            }
        }
        if (lineStart < len) {
            out.append(visualOrder(text.substring(lineStart)));
        }
        return out.toString();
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
}
