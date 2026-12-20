package stirling.software.proprietary.service;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import stirling.software.common.pdf.MarkdownBlock;
import stirling.software.common.pdf.MarkdownBlocks;
import stirling.software.proprietary.model.docparse.ParseQualityReport;
import stirling.software.proprietary.model.docparse.ParseQualityReport.Severity;
import stirling.software.proprietary.model.docparse.ParseQualityReport.Status;
import stirling.software.proprietary.model.docparse.ParseQualityReport.Warning;
import stirling.software.proprietary.model.docparse.ParseQualityReport.WarningCode;

/**
 * Pure, deterministic quality pass over the blocks {@link DocParseService} retained after applying
 * extraction limits. Character counts cover non-whitespace Markdown characters because raw
 * extraction provides no OCR or layout confidence facts.
 */
public final class ParseQualityAnalyzer {

    /**
     * Pages below this many non-whitespace characters, with no table or image, are flagged as
     * low-text. The threshold is deliberately conservative so only sparse pages trip it.
     */
    public static final int LOW_TEXT_CHARACTER_THRESHOLD = 20;

    private static final Pattern GFM_TABLE_DELIMITER =
            Pattern.compile("^\\|?\\s*:?-{3,}:?\\s*(?:\\|\\s*:?-{3,}:?\\s*)*\\|?$");

    private static final Pattern MARKDOWN_LINK = Pattern.compile("\\[[^\\]\\n]+\\]\\([^)\\n]+\\)");

    private ParseQualityAnalyzer() {}

    public static ParseQualityReport analyze(
            List<MarkdownBlock> blocks, int sourcePages, boolean truncated) {
        Map<Integer, PageFacts> pages = new LinkedHashMap<>();
        Set<Integer> covered = new HashSet<>();
        int textCharacters = 0;
        int headingCount = 0;
        int tableCount = 0;
        int linkCount = 0;
        int imagePlaceholderCount = 0;
        int lastCoveredPage = 0;

        for (MarkdownBlock block : blocks) {
            String markdown = block.markdown();
            int characters = nonWhitespaceCharacters(markdown);
            int tables = countTables(markdown);
            boolean image = MarkdownBlocks.isImagePlaceholder(markdown);
            textCharacters += characters;
            tableCount += tables;
            linkCount += countLinks(markdown);
            if (MarkdownBlocks.headingLevel(markdown) > 0) {
                headingCount++;
            }
            if (image) {
                imagePlaceholderCount++;
            }
            int start = Math.max(1, block.pageStart());
            int end = Math.min(sourcePages, block.pageEnd());
            for (int page = start; page <= end; page++) {
                covered.add(page);
                lastCoveredPage = Math.max(lastCoveredPage, page);
                PageFacts facts = pages.computeIfAbsent(page, ignored -> new PageFacts());
                facts.blocks++;
                if (image) {
                    facts.imageBlocks++;
                }
                if (tables > 0) {
                    facts.hasTable = true;
                }
                facts.characters += characters;
            }
        }

        Map<WarningKey, Warning> warnings = new LinkedHashMap<>();
        if (truncated) {
            addWarning(
                    warnings,
                    new Warning(
                            WarningCode.TRUNCATED,
                            Severity.WARNING,
                            "Output was truncated by the configured extraction limits.",
                            null));
        }
        // Truncation stops extraction early, so pages past the last retained block were never
        // attempted; flagging them as missing would fill the report header with one warning per
        // source page. Uncovered pages before that point are still genuine gaps.
        int analyzedThrough = truncated ? lastCoveredPage : sourcePages;
        for (int page = 1; page <= analyzedThrough; page++) {
            PageFacts facts = pages.get(page);
            if (facts == null) {
                addWarning(
                        warnings,
                        new Warning(
                                WarningCode.MISSING_PAGE,
                                Severity.WARNING,
                                "No extracted content for page " + page + ".",
                                page));
                continue;
            }
            if (facts.imageBlocks == facts.blocks) {
                addWarning(
                        warnings,
                        new Warning(
                                WarningCode.IMAGE_ONLY_PAGE,
                                Severity.WARNING,
                                "Page " + page + " contains only image placeholders.",
                                page));
                continue;
            }
            if (!facts.hasTable
                    && facts.imageBlocks == 0
                    && facts.characters < LOW_TEXT_CHARACTER_THRESHOLD) {
                addWarning(
                        warnings,
                        new Warning(
                                WarningCode.LOW_TEXT_PAGE,
                                Severity.WARNING,
                                "Page "
                                        + page
                                        + " has fewer than "
                                        + LOW_TEXT_CHARACTER_THRESHOLD
                                        + " non-whitespace characters of extracted text.",
                                page));
            }
        }

        List<Warning> sortedWarnings = new ArrayList<>(warnings.values());
        sortedWarnings.sort(
                Comparator.comparing(Warning::page, Comparator.nullsFirst(Integer::compareTo))
                        .thenComparing(warning -> warning.code().ordinal())
                        .thenComparing(Warning::message));
        boolean partial =
                truncated
                        || sortedWarnings.stream()
                                .anyMatch(warning -> warning.severity() == Severity.WARNING);
        return new ParseQualityReport(
                partial ? Status.PARTIAL : Status.COMPLETE,
                sourcePages,
                covered.size(),
                blocks.size(),
                textCharacters,
                headingCount,
                tableCount,
                linkCount,
                imagePlaceholderCount,
                sortedWarnings);
    }

    private static void addWarning(Map<WarningKey, Warning> warnings, Warning warning) {
        warnings.putIfAbsent(new WarningKey(warning.code(), warning.page()), warning);
    }

    private static int nonWhitespaceCharacters(String markdown) {
        int count = 0;
        for (int i = 0; i < markdown.length(); i++) {
            if (!Character.isWhitespace(markdown.charAt(i))) {
                count++;
            }
        }
        return count;
    }

    private static int countTables(String markdown) {
        int count = 0;
        for (String line : markdown.split("\\R")) {
            String trimmed = line.strip();
            if (trimmed.contains("|") && GFM_TABLE_DELIMITER.matcher(trimmed).matches()) {
                count++;
            }
        }
        return count;
    }

    private static int countLinks(String markdown) {
        Matcher matcher = MARKDOWN_LINK.matcher(markdown);
        int count = 0;
        while (matcher.find()) {
            count++;
        }
        return count;
    }

    private static final class PageFacts {
        private int blocks;
        private int imageBlocks;
        private boolean hasTable;
        private int characters;
    }

    private record WarningKey(WarningCode code, Integer page) {}
}
