package stirling.software.proprietary.pdf;

import java.text.Normalizer;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Recognises the leading numbering token of a heading ({@code Part I}, {@code Chapter 1}, {@code
 * 1.2.3}, {@code (a)}, {@code (i)}). The rank encodes the scheme's relative depth so callers can
 * map headings onto a shared outline; text with no recognised token returns null.
 */
final class HeadingNumbering {

    private HeadingNumbering() {}

    /** A recognised numbering prefix; {@code remainderOffset} starts the heading title itself. */
    record Token(int rank, int remainderOffset) {}

    private static final Pattern KEYWORD =
            Pattern.compile("^([\\p{L}]+)\\.?\\s+([0-9]+|[\\p{L}]+)(?=\\s|$|[.:;,)])");

    private static final Pattern ARABIC =
            Pattern.compile("^(\\d{1,3}(?:\\.\\d{1,3})*)(\\.)?(\\s+|\\)\\s*)");

    private static final Pattern ROMAN = Pattern.compile("^([IVXLCDM]{1,7})[.)]\\s+");

    private static final Pattern PARENTHETICAL =
            Pattern.compile("^(?:\\(([A-Za-z]{1,6})\\)|([A-Za-z]{1,6})\\))\\s*");

    private static final Pattern ROMAN_VALID =
            Pattern.compile(
                    "^m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$",
                    Pattern.CASE_INSENSITIVE);

    private static final Map<String, Integer> KEYWORD_RANKS = buildKeywordRanks();

    private static Map<String, Integer> buildKeywordRanks() {
        Map<String, Integer> ranks = new HashMap<>();
        addAll(
                ranks,
                1,
                "part",
                "partie",
                "teil",
                "parte",
                "division",
                "división",
                "divisao",
                "divisão",
                "divisione",
                "abteilung",
                "afdeling",
                "deel");
        addAll(
                ranks,
                2,
                "chapter",
                "chapitre",
                "kapitel",
                "capítulo",
                "capitulo",
                "capitolo",
                "hoofdstuk");
        addAll(
                ranks,
                3,
                "section",
                "sección",
                "seccion",
                "secção",
                "seccao",
                "sezione",
                "abschnitt",
                "article",
                "artikel",
                "artículo",
                "articulo",
                "articolo",
                "paragraf",
                "paragraph",
                "avsnitt",
                "seksjon");
        return Map.copyOf(ranks);
    }

    private static void addAll(Map<String, Integer> ranks, int rank, String... words) {
        for (String word : words) {
            ranks.put(fold(word), rank);
        }
    }

    static Token parse(String text) {
        return parse(text, Map.of());
    }

    /**
     * Parses {@code text} with the built-in keyword table plus caller-supplied keyword-to-rank
     * entries. Custom entries override built-ins with the same folded spelling.
     */
    static Token parse(String text, Map<String, Integer> customKeywords) {
        String value = text.stripLeading();
        if (value.isEmpty()) {
            return null;
        }
        Token keyword = parseKeyword(value, customKeywords);
        if (keyword != null) {
            return keyword;
        }
        Matcher arabic = ARABIC.matcher(value);
        if (arabic.find()) {
            String number = arabic.group(1);
            int segments = number.split("\\.").length;
            boolean hasDelimiter = arabic.group(2) != null || arabic.group(3).startsWith(")");
            if (segments > 1 || hasDelimiter) {
                int rank = Math.min(6, 2 + segments);
                return new Token(rank, remainderOffset(value, arabic.end()));
            }
        }
        Matcher roman = ROMAN.matcher(value);
        if (roman.find() && isRoman(roman.group(1))) {
            return new Token(3, remainderOffset(value, roman.end()));
        }
        Matcher paren = PARENTHETICAL.matcher(value);
        if (paren.find()) {
            String token =
                    (paren.group(1) != null ? paren.group(1) : paren.group(2))
                            .toLowerCase(Locale.ROOT);
            if (isRomanArc(token)) {
                return new Token(6, remainderOffset(value, paren.end()));
            }
            if (token.length() == 1) {
                return new Token(5, remainderOffset(value, paren.end()));
            }
        }
        return null;
    }

    /** The heading text after any recognised numbering prefix. */
    static String strip(String text) {
        Token token = parse(text);
        return token == null
                ? text.strip()
                : text.stripLeading().substring(token.remainderOffset());
    }

    private static Token parseKeyword(String value, Map<String, Integer> customKeywords) {
        Matcher m = KEYWORD.matcher(value);
        if (!m.find()) {
            return null;
        }
        String key = fold(m.group(1));
        Integer rank = customKeywords == null ? null : customKeywords.get(key);
        if (rank == null) {
            rank = KEYWORD_RANKS.get(key);
        }
        if (rank == null || !isNumeralToken(m.group(2))) {
            return null;
        }
        return new Token(rank, remainderOffset(value, m.end()));
    }

    private static boolean isNumeralToken(String token) {
        if (token.chars().allMatch(Character::isDigit)) {
            return true;
        }
        return token.codePointCount(0, token.length()) == 1 || isRoman(token);
    }

    private static boolean isRoman(String token) {
        return !token.isEmpty() && ROMAN_VALID.matcher(token).matches();
    }

    private static boolean isRomanArc(String token) {
        if (token.length() == 1) {
            return token.equals("i") || token.equals("v") || token.equals("x");
        }
        return isRoman(token);
    }

    private static int remainderOffset(String text, int end) {
        int i = end;
        while (i < text.length()) {
            char c = text.charAt(i);
            if (Character.isWhitespace(c)
                    || c == '.'
                    || c == ':'
                    || c == ';'
                    || c == ','
                    || c == '-'
                    || c == '\u2013'
                    || c == '\u2014') {
                i++;
            } else {
                break;
            }
        }
        return i;
    }

    private static String fold(String word) {
        String decomposed = Normalizer.normalize(word, Normalizer.Form.NFD);
        StringBuilder out = new StringBuilder(decomposed.length());
        for (int i = 0; i < decomposed.length(); i++) {
            char c = decomposed.charAt(i);
            if (Character.getType(c) != Character.NON_SPACING_MARK) {
                out.append(Character.toLowerCase(c));
            }
        }
        return out.toString();
    }
}
