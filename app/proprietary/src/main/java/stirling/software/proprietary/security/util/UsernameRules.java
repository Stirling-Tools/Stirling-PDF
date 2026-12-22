package stirling.software.proprietary.security.util;

import java.lang.Character.UnicodeScript;
import java.text.Normalizer;
import java.util.EnumSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

import stirling.software.common.util.RegexPatternUtils;

/**
 * The names an account may be stored under: a plain username, or an email address. Authority for
 * {@code UserService.saveUserCore}, which throws when it is not satisfied, so any gate that decides
 * an account can be created later must agree with this or it promises an account the writer will
 * refuse.
 *
 * <p>Non-ASCII letters must fold the same way in DB upper(), equalsIgnoreCase and toLowerCase, and
 * cannot be invisible or mix lookalike scripts.
 */
public final class UsernameRules {

    private static final Set<String> RESERVED = Set.of("all_users", "anonymoususer");

    private static final int FINAL_SIGMA = 0x03C2;

    // Default_Ignorable_Code_Point (Unicode 15.1) entries that are letters or marks
    private static final int[][] INVISIBLE_RANGES = {
        {0x034F, 0x034F},
        {0x115F, 0x1160},
        {0x17B4, 0x17B5},
        {0x180B, 0x180D},
        {0x180F, 0x180F},
        {0x3164, 0x3164},
        {0xFE00, 0xFE0F},
        {0xFFA0, 0xFFA0},
        {0xE0100, 0xE01EF}
    };

    // Scripts in modern everyday use (UAX #31 Table 5); historic ones carry blank-looking letters
    private static final Set<UnicodeScript> RECOMMENDED_SCRIPTS =
            EnumSet.of(
                    UnicodeScript.COMMON,
                    UnicodeScript.INHERITED,
                    UnicodeScript.ARABIC,
                    UnicodeScript.ARMENIAN,
                    UnicodeScript.BENGALI,
                    UnicodeScript.BOPOMOFO,
                    UnicodeScript.CYRILLIC,
                    UnicodeScript.DEVANAGARI,
                    UnicodeScript.ETHIOPIC,
                    UnicodeScript.GEORGIAN,
                    UnicodeScript.GREEK,
                    UnicodeScript.GUJARATI,
                    UnicodeScript.GURMUKHI,
                    UnicodeScript.HAN,
                    UnicodeScript.HANGUL,
                    UnicodeScript.HEBREW,
                    UnicodeScript.HIRAGANA,
                    UnicodeScript.KANNADA,
                    UnicodeScript.KATAKANA,
                    UnicodeScript.KHMER,
                    UnicodeScript.LAO,
                    UnicodeScript.LATIN,
                    UnicodeScript.MALAYALAM,
                    UnicodeScript.MYANMAR,
                    UnicodeScript.ORIYA,
                    UnicodeScript.SINHALA,
                    UnicodeScript.TAMIL,
                    UnicodeScript.TELUGU,
                    UnicodeScript.THAANA,
                    UnicodeScript.THAI,
                    UnicodeScript.TIBETAN);

    // IPA, phonetic and small-capital Latin blocks hold lookalikes of ordinary letters
    private static final Set<Character.UnicodeBlock> LATIN_BLOCKS =
            Set.of(
                    Character.UnicodeBlock.BASIC_LATIN,
                    Character.UnicodeBlock.LATIN_1_SUPPLEMENT,
                    Character.UnicodeBlock.LATIN_EXTENDED_A,
                    Character.UnicodeBlock.LATIN_EXTENDED_B,
                    Character.UnicodeBlock.LATIN_EXTENDED_ADDITIONAL);

    // Script-neutral letters are only allowed as kana marks such as the long vowel ー
    private static final Set<Character.UnicodeBlock> COMMON_LETTER_BLOCKS =
            Set.of(
                    Character.UnicodeBlock.HIRAGANA,
                    Character.UnicodeBlock.KATAKANA,
                    Character.UnicodeBlock.CJK_SYMBOLS_AND_PUNCTUATION);

    // Script mixes Unicode TS #39 allows at its "highly restrictive" level
    private static final List<Set<UnicodeScript>> ALLOWED_SCRIPT_MIXES =
            List.of(
                    EnumSet.of(
                            UnicodeScript.LATIN,
                            UnicodeScript.HAN,
                            UnicodeScript.HIRAGANA,
                            UnicodeScript.KATAKANA),
                    EnumSet.of(UnicodeScript.LATIN, UnicodeScript.HAN, UnicodeScript.HANGUL),
                    EnumSet.of(UnicodeScript.LATIN, UnicodeScript.HAN, UnicodeScript.BOPOMOFO));

    private UsernameRules() {}

    /**
     * The stored form of a name: Unicode NFC.
     *
     * <p>A clipboard, a macOS file name or a PDF can hand us the decomposed form (a + U+0308),
     * which looks identical to the precomposed one and would otherwise be refused as invalid
     * characters, or fail to find the account it names.
     */
    public static String normalize(String username) {
        return username == null ? null : Normalizer.normalize(username, Normalizer.Form.NFC);
    }

    public static boolean isValid(String username) {
        if (username == null || !isNfcStablePerCodePoint(username)) {
            return false;
        }
        // Decomposed input is folded to NFC below; lookalike forms (Kelvin sign, full-width
        // letters) are rejected above instead, so folding can never turn one account's name into
        // another's.
        username = normalize(username);
        if (!hasSafeCharacters(username)) {
            return false;
        }
        RegexPatternUtils patterns = RegexPatternUtils.getInstance();
        boolean matchesShape =
                patterns.getUsernameValidationPattern().matcher(username).matches()
                        || patterns.getEmailValidationPattern().matcher(username).matches();
        return matchesShape && !RESERVED.contains(username.toLowerCase(Locale.ROOT));
    }

    /** Whether one code point may appear in a username; ASCII letters and digits always may. */
    static boolean isAllowedCodePoint(int cp) {
        if (cp < 0x80) {
            return Character.isLetterOrDigit(cp);
        }
        int type = Character.getType(cp);
        boolean letterMarkOrDigit =
                Character.isLetter(cp)
                        || type == Character.NON_SPACING_MARK
                        || type == Character.COMBINING_SPACING_MARK
                        || type == Character.ENCLOSING_MARK
                        || type == Character.DECIMAL_DIGIT_NUMBER;
        if (!letterMarkOrDigit || isInvisible(cp) || !isEverydayLetter(cp)) {
            return false;
        }
        String s = new String(Character.toChars(cp));
        // Compatibility forms (full-width, long s, Kelvin sign) fold onto other letters
        if (!Normalizer.isNormalized(s, Normalizer.Form.NFKC)) {
            return false;
        }
        int upper = Character.toUpperCase(cp);
        int lower = Character.toLowerCase(cp);
        if (cp == FINAL_SIGMA) {
            return true; // Every comparison already treats it as σ, so it cannot merge names
        }
        // Expanding (ß -> SS) or one-way case mappings (ı, İ) let two names fold together
        return s.toUpperCase(Locale.ROOT).equals(new String(Character.toChars(upper)))
                && s.toLowerCase(Locale.ROOT).equals(new String(Character.toChars(lower)))
                && Character.toLowerCase(upper) == lower
                && Character.toUpperCase(lower) == upper;
    }

    private static boolean isEverydayLetter(int cp) {
        UnicodeScript script = UnicodeScript.of(cp);
        Character.UnicodeBlock block = Character.UnicodeBlock.of(cp);
        if (!RECOMMENDED_SCRIPTS.contains(script)) {
            return false;
        }
        if (script == UnicodeScript.LATIN) {
            // U+01C0..U+01C3 are click letters drawn like | ‖ ǂ !
            return LATIN_BLOCKS.contains(block) && (cp < 0x01C0 || cp > 0x01C3);
        }
        return script != UnicodeScript.COMMON
                || !Character.isLetter(cp)
                || COMMON_LETTER_BLOCKS.contains(block);
    }

    private static boolean isInvisible(int cp) {
        for (int[] range : INVISIBLE_RANGES) {
            if (cp >= range[0] && cp <= range[1]) {
                return true;
            }
        }
        return false;
    }

    /**
     * Whether every code point is its own NFC form.
     *
     * <p>A combining mark on its own is stable, so a decomposed name (a + U+0308) passes and gets
     * composed afterwards. A code point that NFC rewrites by itself (Kelvin sign to K, Angstrom
     * sign to Å, full-width letters) does not, because folding those would let one name pass as
     * another.
     */
    private static boolean isNfcStablePerCodePoint(String username) {
        for (int i = 0; i < username.length(); ) {
            int cp = username.codePointAt(i);
            String single = new String(Character.toChars(cp));
            if (!Normalizer.isNormalized(single, Normalizer.Form.NFC)) {
                return false;
            }
            i += Character.charCount(cp);
        }
        return true;
    }

    private static boolean hasSafeCharacters(String username) {
        if (!Normalizer.isNormalized(username, Normalizer.Form.NFC)) {
            return false;
        }
        EnumSet<UnicodeScript> scripts = EnumSet.noneOf(UnicodeScript.class);
        int digitZero = -1;
        for (int i = 0; i < username.length(); ) {
            int cp = username.codePointAt(i);
            i += Character.charCount(cp);
            if (cp < 0x80 && !Character.isLetterOrDigit(cp)) {
                continue; // ASCII separators are left to the shape regex
            }
            if (!isAllowedCodePoint(cp)) {
                return false;
            }
            if (Character.getType(cp) == Character.DECIMAL_DIGIT_NUMBER) {
                // Digits from two numbering systems (1 and ١) read as other characters
                int zero = cp - Character.digit(cp, 10);
                if (digitZero != -1 && digitZero != zero) {
                    return false;
                }
                digitZero = zero;
            }
            UnicodeScript script = UnicodeScript.of(cp);
            if (script != UnicodeScript.COMMON && script != UnicodeScript.INHERITED) {
                scripts.add(script);
            }
        }
        return scripts.size() <= 1
                || ALLOWED_SCRIPT_MIXES.stream().anyMatch(mix -> mix.containsAll(scripts));
    }
}
