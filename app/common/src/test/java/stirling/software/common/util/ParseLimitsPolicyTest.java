package stirling.software.common.util;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.util.ParseLimitsPolicy.Kind;
import stirling.software.common.util.ParseLimitsPolicy.Limits;
import stirling.software.common.util.ParseLimitsPolicy.ParseLimitExceededException;

class ParseLimitsPolicyTest {

    @Test
    void defaultsArePositiveAndConfigurable() {
        Limits defaults = ParseLimitsPolicy.effective(new ApplicationProperties.ParseLimits());
        assertEquals(100L * 1024 * 1024, defaults.maxInputBytes());
        assertEquals(1000, defaults.maxPages());
        assertEquals(10_000, defaults.maxBlocks());
        assertEquals(2_000_000L, defaults.maxExtractedCharacters());

        ApplicationProperties.ParseLimits custom = new ApplicationProperties.ParseLimits();
        custom.setMaxInputBytes(12);
        custom.setMaxPages(3);
        custom.setMaxBlocks(4);
        custom.setMaxExtractedCharacters(5);
        assertEquals(new Limits(12, 3, 4, 5), ParseLimitsPolicy.effective(custom));
    }

    @Test
    void nonPositiveValuesFallBackToDefaultsInsteadOfDisablingSafety() {
        ApplicationProperties.ParseLimits invalid = new ApplicationProperties.ParseLimits();
        invalid.setMaxInputBytes(0);
        invalid.setMaxPages(-1);
        invalid.setMaxBlocks(0);
        invalid.setMaxExtractedCharacters(-5);

        Limits effective = ParseLimitsPolicy.effective(invalid);

        assertEquals(100L * 1024 * 1024, effective.maxInputBytes());
        assertEquals(1000, effective.maxPages());
        assertEquals(10_000, effective.maxBlocks());
        assertEquals(2_000_000L, effective.maxExtractedCharacters());
        assertEquals(effective, ParseLimitsPolicy.effective(null));
    }

    @Test
    void allowsValuesAtTheLimitAndRejectsOnePastEachBoundary() {
        Limits limits = new Limits(10, 2, 3, 20);

        assertDoesNotThrow(
                () -> {
                    ParseLimitsPolicy.requireWithinInputBytes(10, limits);
                    ParseLimitsPolicy.requireWithinPages(2, limits);
                    ParseLimitsPolicy.requireWithinBlocks(3, limits);
                    ParseLimitsPolicy.requireWithinCharacters(20, limits);
                });

        assertLimit(
                Kind.INPUT_BYTES,
                11,
                10,
                () -> ParseLimitsPolicy.requireWithinInputBytes(11, limits));
        assertLimit(Kind.PAGES, 3, 2, () -> ParseLimitsPolicy.requireWithinPages(3, limits));
        assertLimit(Kind.BLOCKS, 4, 3, () -> ParseLimitsPolicy.requireWithinBlocks(4, limits));
        assertLimit(
                Kind.CHARACTERS,
                21,
                20,
                () -> ParseLimitsPolicy.requireWithinCharacters(21, limits));
    }

    private static void assertLimit(Kind kind, long actual, long limit, Runnable call) {
        ParseLimitExceededException error =
                assertThrows(ParseLimitExceededException.class, call::run);
        assertEquals(kind, error.kind());
        assertEquals(actual, error.actual());
        assertEquals(limit, error.limit());
        assertTrue(error.getMessage().contains(kind.setting()));
    }
}
