package stirling.software.proprietary.pdf;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

import stirling.software.jpdfium.text.PageText;
import stirling.software.jpdfium.text.TextChar;
import stirling.software.jpdfium.text.TextLine;
import stirling.software.jpdfium.text.TextWord;

final class HeadingDetector {

    private HeadingDetector() {}

    /** A heading is at most this many words; longer lines are treated as body text. */
    private static final int MAX_HEADING_WORDS = 12;

    /** A heading in a script written without word spaces is at most this many characters. */
    private static final int MAX_HEADING_UNSPACED_CHARS = 30;

    /** Six-letter subset tag PDF writers prepend to embedded font names. */
    private static final Pattern SUBSET_TAG = Pattern.compile("^[A-Z]{6}\\+");

    /** PostScript name fragments denoting a weight heavier than the regular face. */
    private static final String[] BOLD_TOKENS = {
        "bold", "black", "heavy", "semibold", "demi", "ultra", "extrabold"
    };

    /** Style inputs used only to rank headings once they have been detected. */
    record Style(float sizeRatio, boolean bold, boolean italic, boolean allCaps) {}

    /** PostScript name fragments denoting a slanted face. */
    private static final Pattern ITALIC = Pattern.compile("italic|oblique|slant");

    /** PostScript name fragments denoting an all-caps face. */
    private static final Pattern CAPS_FACE = Pattern.compile("allcaps|smallcaps");

    /**
     * URW/Nimbus bold is "-Medi", TeX bold extended is CMBX/CMSSBX. "Medium" is excluded: matching
     * it makes whole CJK paragraphs bold.
     */
    private static final Pattern OTHER_BOLD = Pattern.compile("medi(?!um)|cm(ss)?bx");

    /**
     * A float label followed by its number: set like a heading but naming an illustration, not a
     * section.
     */
    private static final Pattern CAPTION =
            Pattern.compile(
                    "^(table|figure|fig|chart|exhibit|plate|scheme|graph|diagram|illustration)"
                            + "\\s*\\.?\\s*\\d",
                    Pattern.CASE_INSENSITIVE);

    /** A numbered section clause: {@code 3.}, {@code 6.2.}, {@code 7.2.1} followed by a name. */
    private static final Pattern CLAUSE = Pattern.compile("^\\d{1,2}(\\.\\d{1,2})*\\.?\\s+\\p{Lu}");

    /**
     * Two sentences in a row: a bold run-in lead-in, not a heading. The lower-case letters before
     * the stop keep it off section numbers.
     */
    private static final Pattern RUNS_ON = Pattern.compile("\\p{Ll}{3}[.!?][\\s\\u00a0]+\\p{Lu}");

    /** Size ratio at which a line is a level-1 heading on size alone. */
    private static final float H1_RATIO = 1.4f;

    /** Size ratio at which a line is a level-2 heading on size alone. */
    private static final float H2_RATIO = 1.3f;

    /**
     * A section number ending in a period. Stricter than {@link #CLAUSE}: only the period tells a
     * clause from a header's page number.
     */
    private static final Pattern NUMBERED_CLAUSE =
            Pattern.compile("^\\d{1,2}(\\.\\d{1,2})*\\.\\s+\\p{Lu}");

    /**
     * True when every cased letter is a capital; digits and uncased scripts do not count, so {@code
     * BIO 181} qualifies.
     */
    private static boolean isAllCaps(String text) {
        int upper = 0;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (Character.isLowerCase(c)) {
                return false;
            }
            if (Character.isUpperCase(c)) {
                upper++;
            }
        }
        return upper >= 2;
    }

    /** Typographic properties of a detected heading, for document-level hierarchy fallback. */
    static Style style(
            String lineText,
            float lineHeight,
            List<TextWord> words,
            float medianBodySize,
            float medianBodyHeight,
            String bodyFont) {
        String text = lineText.strip();
        float ratio = sizeRatio(lineHeight, words, medianBodySize, medianBodyHeight);
        String font = normalisedFont(words).toLowerCase(Locale.ROOT);
        boolean bold = isBold(words) && !normalisedFont(words).equals(normalise(bodyFont));
        boolean italic = ITALIC.matcher(font).find();
        boolean allCaps = isAllCaps(text) || CAPS_FACE.matcher(font).find();
        return new Style(ratio > 0f ? ratio : 1f, bold, italic, allCaps);
    }

    /**
     * Markdown heading prefix from size, brevity, isolation and weight, never text matching. Bold
     * is vetoed on the body face itself.
     */
    static String headingPrefix(
            TextLine line,
            float medianBodySize,
            float medianBodyHeight,
            String bodyFont,
            boolean isolated) {
        return headingPrefix(
                line.text(),
                line.height(),
                line.words(),
                medianBodySize,
                medianBodyHeight,
                bodyFont,
                isolated);
    }

    /**
     * Geometry-only overload, judging a merged line on its merged text, height and words. Boldness
     * counts only when the face differs from {@code bodyFont}.
     */
    static String headingPrefix(
            String lineText,
            float lineHeight,
            List<TextWord> words,
            float medianBodySize,
            float medianBodyHeight,
            String bodyFont,
            boolean isolated) {
        String text = lineText.strip();
        if (text.isEmpty() || tooLongForHeading(text)) {
            return "";
        }
        float ratio = sizeRatio(lineHeight, words, medianBodySize, medianBodyHeight);
        if (ratio < 0f) {
            return "";
        }
        // A heading names something. A line with no word in it is a value, an equation fragment or
        // a chart label, however large it is set; a caption names a float, not a section.
        if (CAPTION.matcher(text).find() || !hasWord(text)) {
            return "";
        }
        if (RUNS_ON.matcher(text).find()) {
            return "";
        }

        // Bold only marks a heading when it stands out from the body face. Some documents set
        // the whole body in a bold-named font, where boldness carries no structural meaning.
        boolean bold = isBold(words) && !normalisedFont(words).equals(normalise(bodyFont));
        // A line that reads as a sentence is prose, unless it carries heading typography.
        if (endsLikeSentence(text) && !bold && ratio <= H2_RATIO) {
            return "";
        }

        if (ratio > H1_RATIO) {
            return "# ";
        }
        if (ratio > H2_RATIO) {
            return "## ";
        }
        // A numbered clause: the section number is the structure, so it needs no blank line above
        // it to be one. Requiring a capital after the number keeps ordinary list items out.
        if (bold && CLAUSE.matcher(text).find()) {
            return "### ";
        }
        // Same size as the body but bold and starting its own block: a run-in section heading.
        if (bold && isolated && hasWord(text)) {
            return "### ";
        }
        // Some documents give a clause heading no size and no weight, only capitals. Capitals
        // alone are not enough — a run of them is as often a banner, an address or a table label —
        // so the section number carries the evidence the typography does not.
        if (isolated
                && !endsLikeSentence(text)
                && wordCount(text) >= 3
                && isAllCaps(text)
                && NUMBERED_CLAUSE.matcher(text).find()) {
            return "### ";
        }
        return "";
    }

    private static float sizeRatio(
            float lineHeight, List<TextWord> words, float medianBodySize, float medianBodyHeight) {
        float dominant = dominantFontSize(words);
        float value;
        float baseline;
        if (dominant > 2f && medianBodySize > 2f) {
            value = dominant;
            baseline = medianBodySize;
        } else {
            float glyph = glyphHeight(words);
            value = glyph > 0f ? glyph : lineHeight;
            baseline = medianBodyHeight;
        }
        return baseline <= 0f ? -1f : value / baseline;
    }

    /**
     * Quantile of a line's glyph heights taken as its size: high enough for the cap band, low
     * enough that one rogue glyph box cannot set it.
     */
    private static final float GLYPH_HEIGHT_QUANTILE = 0.8f;

    /**
     * A line's type size from its glyphs, for PDFs encoding visual size in the text matrix; the
     * line box runs ascender to descender.
     */
    private static float glyphHeight(List<TextWord> words) {
        int capacity = 0;
        for (TextWord word : words) {
            capacity += word.chars().size();
        }
        if (capacity == 0) {
            return 0f;
        }
        float[] heights = new float[capacity];
        int n = 0;
        for (TextWord word : words) {
            for (TextChar ch : word.chars()) {
                if (ch.isWhitespace() || ch.isNewline()) {
                    continue;
                }
                // Letters and digits only: brackets and maths operators are drawn taller than the
                // cap height, so an equation would measure as display type.
                if (!Character.isLetterOrDigit(ch.toChar())) {
                    continue;
                }
                float h = ch.height();
                if (Float.isFinite(h) && h > 0f) {
                    heights[n++] = h;
                }
            }
        }
        if (n == 0) {
            return 0f;
        }
        Arrays.sort(heights, 0, n);
        return heights[(int) (GLYPH_HEIGHT_QUANTILE * (n - 1))];
    }

    private static String normalise(String fontName) {
        return SUBSET_TAG.matcher(fontName == null ? "" : fontName).replaceFirst("");
    }

    private static String normalisedFont(List<TextWord> words) {
        return normalise(dominantFontName(words));
    }

    /** Most-used font across the document, weighted by glyph count: the body face. */
    static String bodyFont(List<PageText> allPages) {
        Map<String, Integer> counts = new HashMap<>();
        for (PageText page : allPages) {
            for (TextChar ch : page.chars()) {
                if (ch.isWhitespace() || ch.isNewline()) {
                    continue;
                }
                String name = ch.fontName();
                if (name != null && !name.isBlank()) {
                    counts.merge(normalise(name), 1, Integer::sum);
                }
            }
        }
        String dominant = "";
        int max = -1;
        for (Map.Entry<String, Integer> e : counts.entrySet()) {
            if (e.getValue() > max) {
                max = e.getValue();
                dominant = e.getKey();
            }
        }
        return dominant;
    }

    /** A heading is made of words: at least two letters, and letters at least half the glyphs. */
    private static boolean hasWord(String text) {
        int letters = 0;
        int glyphs = 0;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (Character.isWhitespace(c)) {
                continue;
            }
            glyphs++;
            if (Character.isLetter(c)) {
                letters++;
            }
        }
        return letters >= 2 && letters * 2 >= glyphs;
    }

    /**
     * True when a line should be emphasised as bold rather than promoted: bold, short, and not a
     * full sentence.
     */
    static boolean isBoldLabel(String lineText, List<TextWord> words) {
        String text = lineText.strip();
        if (text.isEmpty() || tooLongForHeading(text) || endsLikeSentence(text)) {
            return false;
        }
        if (RUNS_ON.matcher(text).find()) {
            return false;
        }
        return hasWord(text) && isBold(words);
    }

    private static int wordCount(String text) {
        return text.split("\\s+").length;
    }

    /** Whitespace tokens do not measure a line written in a script with no word spaces. */
    private static boolean tooLongForHeading(String text) {
        return wordCount(text) > MAX_HEADING_WORDS
                || unspacedScriptChars(text) > MAX_HEADING_UNSPACED_CHARS;
    }

    private static int unspacedScriptChars(String text) {
        int n = 0;
        for (int i = 0; i < text.length(); ) {
            int cp = text.codePointAt(i);
            if (isUnspacedScript(cp)) {
                n++;
            }
            i += Character.charCount(cp);
        }
        return n;
    }

    private static boolean isUnspacedScript(int cp) {
        Character.UnicodeScript s = Character.UnicodeScript.of(cp);
        return s == Character.UnicodeScript.HAN
                || s == Character.UnicodeScript.HIRAGANA
                || s == Character.UnicodeScript.KATAKANA
                || s == Character.UnicodeScript.THAI
                || s == Character.UnicodeScript.LAO
                || s == Character.UnicodeScript.KHMER
                || s == Character.UnicodeScript.MYANMAR;
    }

    private static boolean endsLikeSentence(String text) {
        char last = text.charAt(text.length() - 1);
        // Ideographic and full-width stops end a sentence exactly as the ASCII ones do.
        return last == '.'
                || last == '!'
                || last == '?'
                || last == '\u3002'
                || last == '\uff01'
                || last == '\uff1f'
                || last == '\uff61';
    }

    /** True when the line's dominant font is bold, inferred from PostScript font names. */
    private static boolean isBold(List<TextWord> words) {
        String lower = normalisedFont(words).toLowerCase(Locale.ROOT);
        for (String token : BOLD_TOKENS) {
            if (lower.contains(token)) {
                return true;
            }
        }
        return OTHER_BOLD.matcher(lower).find();
    }

    private static String dominantFontName(List<TextWord> words) {
        Map<String, Integer> counts = new HashMap<>();
        for (TextWord word : words) {
            for (TextChar ch : word.chars()) {
                if (ch.isWhitespace() || ch.isNewline()) {
                    continue;
                }
                String name = ch.fontName();
                if (name != null && !name.isBlank()) {
                    counts.merge(name, 1, Integer::sum);
                }
            }
        }
        String dominantFont = "";
        int max = -1;
        for (Map.Entry<String, Integer> e : counts.entrySet()) {
            if (e.getValue() > max) {
                max = e.getValue();
                dominantFont = e.getKey();
            }
        }
        return dominantFont;
    }

    /** Computes the median glyph font size across all pages. */
    static float medianFontSize(List<PageText> allPages) {
        List<Float> sizes = new ArrayList<>();
        for (PageText page : allPages) {
            for (TextChar ch : page.chars()) {
                if (!ch.isWhitespace() && !ch.isNewline() && ch.fontSize() > 0f) {
                    sizes.add(ch.fontSize());
                }
            }
        }
        return median(sizes, 12f);
    }

    /**
     * Body baseline for the height path: median per-line {@link #glyphHeight} weighted by glyph
     * count, so tiny axis labels cannot drag it down.
     */
    static float medianLineHeight(List<PageText> allPages) {
        List<float[]> weighted = new ArrayList<>();
        double total = 0;
        for (PageText page : allPages) {
            for (TextLine line : page.lines()) {
                if (line.text().isBlank()) {
                    continue;
                }
                float h = glyphHeight(line.words());
                if (h <= 0f) {
                    h = line.height();
                }
                if (h <= 0f) {
                    continue;
                }
                float w = glyphCount(line);
                weighted.add(new float[] {h, w});
                total += w;
            }
        }
        if (weighted.isEmpty()) {
            return 12f;
        }
        weighted.sort(Comparator.comparingDouble(p -> p[0]));
        double half = total / 2d;
        double seen = 0;
        for (float[] p : weighted) {
            seen += p[1];
            if (seen >= half) {
                return p[0];
            }
        }
        return weighted.get(weighted.size() - 1)[0];
    }

    /** How much text a line carries, in glyphs; at least one so an empty line still counts. */
    private static float glyphCount(TextLine line) {
        int glyphs = 0;
        for (TextWord word : line.words()) {
            for (TextChar ch : word.chars()) {
                if (!ch.isWhitespace() && !ch.isNewline()) {
                    glyphs++;
                }
            }
        }
        return Math.max(1, glyphs);
    }

    private static float median(List<Float> values, float fallback) {
        if (values.isEmpty()) {
            return fallback;
        }
        Collections.sort(values);
        int mid = values.size() / 2;
        if (values.size() % 2 == 0) {
            return (values.get(mid - 1) + values.get(mid)) / 2f;
        }
        return values.get(mid);
    }

    /**
     * The font size appearing most often by character count in the line; ties go to the larger
     * size.
     */
    private static float dominantFontSize(List<TextWord> words) {
        Map<Float, Integer> counts = new HashMap<>();
        for (TextWord word : words) {
            for (TextChar ch : word.chars()) {
                if (!ch.isWhitespace() && !ch.isNewline() && ch.fontSize() > 0f) {
                    counts.merge(ch.fontSize(), 1, Integer::sum);
                }
            }
        }
        if (counts.isEmpty()) {
            return 0f;
        }
        float dominant = 0f;
        int maxCount = -1;
        for (Map.Entry<Float, Integer> entry : counts.entrySet()) {
            int count = entry.getValue();
            float size = entry.getKey();
            if (count > maxCount || (count == maxCount && size > dominant)) {
                maxCount = count;
                dominant = size;
            }
        }
        return dominant;
    }
}
