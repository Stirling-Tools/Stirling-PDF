package stirling.software.proprietary.security.util;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.text.Normalizer;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class UsernameRulesTest {

    @ParameterizedTest
    @ValueSource(
            strings = {
                "abc",
                "john_doe1",
                "first.last+tag@example.com",
                "a-b.c@d_e",
                "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                "ops@example.com",
                "ADMIN2"
            })
    void namesValidBeforeUnicodeSupportStayValid(String name) {
        assertTrue(UsernameRules.isValid(name));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "王伟",
                "张三丰",
                "Dvořák",
                "José",
                "Jürgen.Müller",
                "Иван",
                "محمد",
                "田中@example.jp",
                "たなか",
                "김민준",
                "スーパー",
                "Nguyễn",
                "ΝΙΚΟΣ",
                "Νίκος",
                "محمد١٢"
            })
    void acceptsUnicodeLetters(String name) {
        assertTrue(UsernameRules.isValid(name));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "a",
                "-admin",
                "ad..min",
                "has space",
                "<script>",
                "a<b>c",
                "o'brien",
                "a\"b",
                "a&b",
                "a/b",
                "a\\b",
                "\u738B\u202E\u4F1F",
                "\u738B\u200B\u4F1F",
                "\u738B\t\u4F1F",
                "\u540D\u5B57\uD83D\uDE00",
                "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                "all_users",
                "AnonymousUser",
                // Invisible letters and marks
                "admin\u034F",
                "admin\uFE0F",
                "\u3164\u3164",
                "ab\u115F",
                // Compatibility forms that fold onto other letters
                "\uFF41\uFF44\uFF4D\uFF49\uFF4E",
                "anonymou\u017Fu\u017Fer",
                "all_u\u017Fers",
                "\u212Aaren",
                "\u03F4eo",
                // One-way or expanding case mappings
                "adm\u0131n",
                "\u0130van",
                "stra\u00DFe",
                "a\u1E9Eb",
                // Historic-script blanks and phonetic lookalikes
                "\uD80D\uDC41\uD80D\uDC41",
                "\u0251dmin",
                "\u0261reg",
                "pau\u01C0",
                "\u1D00dmin",
                "\u0251ll_users",
                // Mixed scripts and digit systems
                "\u0430dmin",
                "user1\u0661",
                "user\u0661\u0662",
                "\u0627user"
            })
    void rejectsSymbolsInvisiblesLookalikesAndReservedNames(String name) {
        assertFalse(UsernameRules.isValid(name));
    }

    @Test
    void acceptsDecomposedFormBecauseItFoldsOntoOneAccount() {
        String decomposed = Normalizer.normalize("José", Normalizer.Form.NFD);
        // Accepted, and the stored form is the precomposed one, so one unique index covers both.
        assertTrue(UsernameRules.isValid(decomposed));
        assertEquals("José", UsernameRules.normalize(decomposed));
        assertFalse(UsernameRules.isValid(null));
    }

    @Test
    void everyAllowedCodePointFoldsTheSameWayInEveryComparison() {
        // equalsIgnoreCase groups by lower(upper(c)); DB upper() groups by upper(c)
        Map<Integer, Integer> upperByFold = new HashMap<>();
        for (int cp = 0; cp <= Character.MAX_CODE_POINT; cp++) {
            if (!UsernameRules.isAllowedCodePoint(cp)) {
                continue;
            }
            String s = new String(Character.toChars(cp));
            assertTrue(Normalizer.isNormalized(s, Normalizer.Form.NFKC), hex(cp));
            int upper = Character.toUpperCase(cp);
            int lower = Character.toLowerCase(cp);
            assertEquals(new String(Character.toChars(upper)), s.toUpperCase(Locale.ROOT), hex(cp));
            assertEquals(new String(Character.toChars(lower)), s.toLowerCase(Locale.ROOT), hex(cp));
            if (cp != 0x03C2) { // final sigma folds one way onto σ, checked by the map below
                assertEquals(lower, Character.toLowerCase(upper), hex(cp));
                assertEquals(upper, Character.toUpperCase(lower), hex(cp));
            }
            Integer seen = upperByFold.putIfAbsent(Character.toLowerCase(upper), upper);
            assertTrue(seen == null || seen.intValue() == upper, hex(cp));
        }
    }

    @Test
    void decomposedInputIsAcceptedAndFoldsOntoThePrecomposedName() {
        String nfd = "a\u0308li"; // a + combining diaeresis
        String nfc = "\u00E4li"; // precomposed
        assertFalse(Normalizer.isNormalized(nfd, Normalizer.Form.NFC));
        assertNotEquals(nfd, nfc);

        assertEquals(nfc, UsernameRules.normalize(nfd));
        assertEquals(nfc, UsernameRules.normalize(nfc));
        // Both spellings name the same account, so one unique index covers them.
        assertEquals(UsernameRules.normalize(nfd), UsernameRules.normalize(nfc));

        assertTrue(UsernameRules.isValid(nfd), "decomposed input is valid once normalized");
        assertTrue(UsernameRules.isValid(nfc));
    }

    @Test
    void normalizeLeavesNullOrPlainAsciiNamesAlone() {
        assertNull(UsernameRules.normalize(null));
        assertEquals("validUser", UsernameRules.normalize("validUser"));
    }

    private static String hex(int cp) {
        return "U+" + Integer.toHexString(cp).toUpperCase(Locale.ROOT);
    }
}
