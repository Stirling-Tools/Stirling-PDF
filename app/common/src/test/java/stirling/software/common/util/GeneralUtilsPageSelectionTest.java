package stirling.software.common.util;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;

import java.time.Duration;
import java.util.Collections;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class GeneralUtilsPageSelectionTest {

    @ParameterizedTest
    @ValueSource(strings = {"100n", "n+100", ",,", "99", "100n,99", "0"})
    void rejectsSelectionsThatResolveToNoPages(String selection) {
        assertThrows(
                IllegalArgumentException.class,
                () -> GeneralUtils.requireValidPageSelection(selection, 5));
    }

    @ParameterizedTest
    @ValueSource(strings = {"1 2", "a ll", "-1", "3-1", "n+"})
    void rejectsMalformedTokensInsteadOfRemovingInternalWhitespace(String selection) {
        assertThrows(
                IllegalArgumentException.class,
                () -> GeneralUtils.requireValidPageSelection(selection, 15));
    }

    @ParameterizedTest
    @ValueSource(strings = {"0-3", "0 - 3"})
    void acceptsARangeStartingAtZeroAsStartingAtPageOne(String selection) {
        assertDoesNotThrow(() -> GeneralUtils.requireValidPageSelection(selection, 5));
        assertEquals(List.of(1, 2, 3), GeneralUtils.parsePageList(selection, 5, true));
    }

    @Test
    void acceptsAZeroAlongsideAPageThatMatches() {
        assertDoesNotThrow(() -> GeneralUtils.requireValidPageSelection("0,2", 5));
        assertEquals(List.of(2), GeneralUtils.parsePageList("0,2", 5, true));
    }

    @ParameterizedTest
    @ValueSource(strings = {"1,99", "1,100n", "1,n+100"})
    void acceptsSelectionsThatMatchSomePagesInASmallerBatchDocument(String selection) {
        assertDoesNotThrow(() -> GeneralUtils.requireValidPageSelection(selection, 5));
        assertEquals(List.of(1), GeneralUtils.parsePageList(selection, 5, true));
    }

    @ParameterizedTest
    @ValueSource(strings = {" 1 - 3 ", "1-3", "1 - "})
    void acceptsRangeWhitespaceSupportedByTheParser(String selection) {
        assertDoesNotThrow(() -> GeneralUtils.requireValidPageSelection(selection, 3));
        assertEquals(List.of(1, 2, 3), GeneralUtils.parsePageList(selection, 3, true));
    }

    @Test
    void acceptsNFunctionsThatActuallyMatch() {
        GeneralUtils.requireValidPageSelection("2n+1", 5);
        assertEquals(List.of(3, 5), GeneralUtils.parsePageList("2n+1", 5, true));
    }

    @Test
    void acceptsNestedParenthesesInNFunctions() {
        assertDoesNotThrow(() -> GeneralUtils.requireValidPageSelection("((n+1))", 5));
        assertEquals(List.of(2, 3, 4, 5), GeneralUtils.parsePageList("((n+1))", 5, true));
        assertDoesNotThrow(() -> GeneralUtils.requireValidPageSelection("(2*(n+1))", 8));
        assertEquals(List.of(4, 6, 8), GeneralUtils.parsePageList("(2*(n+1))", 8, true));
    }

    @Test
    void rejectsMultiHyphenTokensAsMalformedInsteadOfExpandingToOpenRanges() {
        for (String malformed : List.of("1--3", "1-5-9")) {
            assertThrows(
                    IllegalArgumentException.class,
                    () -> GeneralUtils.requireValidPageSelection(malformed, 10),
                    malformed);
            assertEquals(List.of(), GeneralUtils.parsePageList(malformed, 10, true), malformed);
        }
    }

    @Test
    void allowsFullDocumentRangeOnDocumentsOverTenThousandPages() {
        assertTimeoutPreemptively(
                Duration.ofSeconds(2),
                () -> {
                    assertDoesNotThrow(() -> GeneralUtils.requireValidPageSelection("1-", 100_000));
                    List<Integer> pages = GeneralUtils.parsePageList("1-", 100_000, true);
                    assertEquals(100_000, pages.size());
                    assertEquals(1, pages.get(0));
                    assertEquals(100_000, pages.get(99_999));
                });
    }

    @Test
    void clampsHugeRangesWithoutScanningPastTheDocumentOrOverflowing() {
        assertTimeoutPreemptively(
                Duration.ofSeconds(2),
                () -> {
                    assertEquals(
                            List.of(1, 2, 3, 4, 5),
                            GeneralUtils.parsePageList("1-2147483647", 5, true));
                    assertEquals(List.of(4, 5), GeneralUtils.parsePageList("4-773730333", 5, true));
                    assertEquals(
                            List.of(0, 1, 2), GeneralUtils.parsePageList("1-2147483647", 3, false));
                });
    }

    @Test
    void validatesRepeatedNFunctionsWithoutExpandingEveryTokenForEveryN() {
        String selection = String.join(",", Collections.nCopies(100, "n"));
        assertTimeoutPreemptively(
                Duration.ofSeconds(2),
                () ->
                        assertDoesNotThrow(
                                () -> GeneralUtils.requireValidPageSelection(selection, 10000)));
        List<Integer> pages =
                assertTimeoutPreemptively(
                        Duration.ofSeconds(2),
                        () -> GeneralUtils.parsePageList(selection, 10000, true));
        assertEquals(10000, pages.size());
        assertEquals(1, pages.get(0));
        assertEquals(10000, pages.get(9999));
    }

    @Test
    void rejectsOverComplexNFunctionsWithoutEvaluatingEveryN() {
        String huge = "n".repeat(1500) + "2-2" + "n".repeat(500);
        assertTimeoutPreemptively(
                Duration.ofSeconds(2),
                () -> {
                    assertThrows(
                            IllegalArgumentException.class,
                            () -> GeneralUtils.requireValidPageSelection(huge, 6652));
                    assertThrows(
                            IllegalArgumentException.class,
                            () -> GeneralUtils.requireWellFormedPageSelection(huge, 6652));
                    assertEquals(List.of(), GeneralUtils.parsePageList(huge, 6652, true));
                });
        assertTimeoutPreemptively(
                Duration.ofSeconds(2),
                () ->
                        assertThrows(
                                IllegalArgumentException.class,
                                () -> GeneralUtils.evaluateNFunc(huge, 6652)));
        assertThrows(
                IllegalArgumentException.class, () -> GeneralUtils.evaluateNFunc("n".repeat(9), 5));
        assertThrows(
                IllegalArgumentException.class,
                () -> GeneralUtils.evaluateNFunc("n+1".repeat(11), 5));
    }

    @Test
    void boundsWorkAcrossManyDistinctNFunctions() {
        String selection =
                java.util.stream.IntStream.range(0, 100)
                        .mapToObj(i -> "n+" + (20000 + i))
                        .collect(java.util.stream.Collectors.joining(","));
        assertTimeoutPreemptively(
                Duration.ofSeconds(2),
                () -> {
                    assertThrows(
                            IllegalArgumentException.class,
                            () -> GeneralUtils.requireValidPageSelection(selection, 10000));
                    assertThrows(
                            IllegalArgumentException.class,
                            () -> GeneralUtils.parsePageList(selection, 10000, true));
                });
    }

    @Test
    void overlappingRangesKeepFirstSeenOrder() {
        assertEquals(List.of(3, 4, 5, 1, 2, 6), GeneralUtils.parsePageList("3-5,1-3,4-6", 6, true));
    }

    @Test
    void boundsOverlappingRangeExpansion() {
        String selection =
                java.util.stream.IntStream.range(1, 21)
                        .mapToObj(i -> i + "-10000")
                        .collect(java.util.stream.Collectors.joining(","));
        assertTimeoutPreemptively(
                Duration.ofSeconds(2),
                () -> {
                    assertThrows(
                            IllegalArgumentException.class,
                            () -> GeneralUtils.requireValidPageSelection(selection, 10000));
                    assertThrows(
                            IllegalArgumentException.class,
                            () -> GeneralUtils.parsePageList(selection, 10000, true));
                });
    }

    @Test
    void boundsRetainedPagesForManyDistinctExpressions() {
        String selection =
                java.util.stream.IntStream.rangeClosed(1, 1000)
                        .mapToObj(i -> "n+" + i)
                        .collect(java.util.stream.Collectors.joining(","));
        assertTimeoutPreemptively(
                Duration.ofSeconds(2),
                () -> {
                    assertThrows(
                            IllegalArgumentException.class,
                            () -> GeneralUtils.requireValidPageSelection(selection, 10000));
                    assertThrows(
                            IllegalArgumentException.class,
                            () -> GeneralUtils.parsePageList(selection, 10000, true));
                });
    }

    @Test
    void acceptsRepeatedAndMultipleDistinctNFunctionsOnLargeDocuments() {
        assertTimeoutPreemptively(
                Duration.ofSeconds(2),
                () -> {
                    assertDoesNotThrow(
                            () -> GeneralUtils.requireValidPageSelection("n,2n,2n", 10000));
                    List<Integer> repeated = GeneralUtils.parsePageList("n,2n,2n", 10000, true);
                    assertEquals(10000, repeated.size());

                    assertDoesNotThrow(
                            () -> GeneralUtils.requireValidPageSelection("3n-2,3n-1,3n", 10000));
                    List<Integer> interleaved =
                            GeneralUtils.parsePageList("3n-2,3n-1,3n", 10000, true);
                    assertEquals(10000, interleaved.size());
                });
    }

    @ParameterizedTest
    @ValueSource(strings = {"99", "5-10", "100n", "0", "0-2"})
    void wellFormedCheckAllowsSelectionsThatMatchNoPage(String selection) {
        assertDoesNotThrow(() -> GeneralUtils.requireWellFormedPageSelection(selection, 3));
    }

    @ParameterizedTest
    @ValueSource(strings = {"-1", "abc", "3-1", ",,,", " , "})
    void wellFormedCheckStillRejectsMalformedTokens(String selection) {
        assertThrows(
                IllegalArgumentException.class,
                () -> GeneralUtils.requireWellFormedPageSelection(selection, 3));
    }
}
