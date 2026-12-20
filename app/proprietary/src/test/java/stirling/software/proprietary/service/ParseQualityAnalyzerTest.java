package stirling.software.proprietary.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.Test;

import stirling.software.common.pdf.MarkdownBlock;
import stirling.software.common.pdf.MarkdownBlocks;
import stirling.software.proprietary.model.docparse.ParseQualityReport;
import stirling.software.proprietary.model.docparse.ParseQualityReport.Severity;
import stirling.software.proprietary.model.docparse.ParseQualityReport.Status;
import stirling.software.proprietary.model.docparse.ParseQualityReport.Warning;
import stirling.software.proprietary.model.docparse.ParseQualityReport.WarningCode;

/** Deterministic parse-quality diagnostics over post-limit extraction blocks. */
class ParseQualityAnalyzerTest {

    @Test
    void mixedDocumentReportsCoverageCountsAndSortedPageWarnings() {
        List<MarkdownBlock> blocks =
                List.of(
                        new MarkdownBlock("# Invoice", 1, 1),
                        new MarkdownBlock(
                                "Invoice body text links to [terms](https://example.com/terms).",
                                1,
                                1),
                        new MarkdownBlock(
                                MarkdownBlocks.IMAGE_PLACEHOLDER + ": 100x100px, JPG>", 3, 3),
                        new MarkdownBlock("## Details", 4, 4),
                        new MarkdownBlock("| Item | Qty |\n| --- | --- |\n| A | 1 |", 4, 4),
                        new MarkdownBlock("Hi", 5, 5));

        ParseQualityReport report = ParseQualityAnalyzer.analyze(blocks, 6, false);

        assertEquals(Status.PARTIAL, report.status());
        assertEquals(6, report.sourcePages());
        assertEquals(4, report.coveredPages());
        assertEquals(6, report.blockCount());
        assertEquals(129, report.textCharacters());
        assertEquals(2, report.headingCount());
        assertEquals(1, report.tableCount());
        assertEquals(1, report.linkCount());
        assertEquals(1, report.imagePlaceholderCount());
        assertEquals(
                List.of(
                        WarningCode.MISSING_PAGE,
                        WarningCode.IMAGE_ONLY_PAGE,
                        WarningCode.LOW_TEXT_PAGE,
                        WarningCode.MISSING_PAGE),
                report.warnings().stream().map(Warning::code).toList());
        assertEquals(List.of(2, 3, 5, 6), report.warnings().stream().map(Warning::page).toList());
        assertTrue(report.warnings().stream().allMatch(w -> w.severity() == Severity.WARNING));
        assertTrue(report.warnings().stream().noneMatch(w -> w.message().isBlank()));
    }

    @Test
    void cleanDocumentWithAStitchedBlockIsCompleteWithoutWarnings() {
        List<MarkdownBlock> blocks =
                List.of(
                        new MarkdownBlock("# Summary", 1, 1),
                        new MarkdownBlock(
                                "This paragraph has enough extracted text for page one.", 1, 1),
                        new MarkdownBlock(
                                "This sentence continues across the break with enough text.",
                                1,
                                2));

        ParseQualityReport report = ParseQualityAnalyzer.analyze(blocks, 2, false);

        assertEquals(Status.COMPLETE, report.status());
        assertEquals(2, report.sourcePages());
        assertEquals(2, report.coveredPages());
        assertEquals(3, report.blockCount());
        assertTrue(report.warnings().isEmpty());
    }

    @Test
    void truncatedDocumentIsPartialAndSkipsUnattemptedPagesAsMissing() {
        List<MarkdownBlock> blocks =
                List.of(
                        new MarkdownBlock(
                                "Enough extracted text for the first page is present.", 1, 1),
                        new MarkdownBlock("More extracted text on the third page.", 3, 3));

        ParseQualityReport report = ParseQualityAnalyzer.analyze(blocks, 5, true);

        assertEquals(Status.PARTIAL, report.status());
        assertEquals(2, report.coveredPages());
        assertEquals(
                List.of(WarningCode.TRUNCATED, WarningCode.MISSING_PAGE),
                report.warnings().stream().map(Warning::code).toList());
        assertNull(report.warnings().get(0).page());
        assertEquals(2, report.warnings().get(1).page());
        assertTrue(report.warnings().stream().allMatch(w -> w.severity() == Severity.WARNING));
    }

    @Test
    void lowTextThresholdIsBoundaryAndSkipsTableOrImagePages() {
        List<MarkdownBlock> blocks =
                List.of(
                        new MarkdownBlock("1234567890123456789", 1, 1),
                        new MarkdownBlock("12345678901234567890", 2, 2),
                        new MarkdownBlock("|a|\n|---|\n|1|", 3, 3),
                        new MarkdownBlock(MarkdownBlocks.IMAGE_PLACEHOLDER + ">", 4, 4),
                        new MarkdownBlock(MarkdownBlocks.IMAGE_PLACEHOLDER + ">", 5, 5),
                        new MarkdownBlock("Hi", 5, 5));

        ParseQualityReport report = ParseQualityAnalyzer.analyze(blocks, 5, false);

        assertEquals(
                List.of(WarningCode.LOW_TEXT_PAGE, WarningCode.IMAGE_ONLY_PAGE),
                report.warnings().stream().map(Warning::code).toList());
        assertEquals(List.of(1, 4), report.warnings().stream().map(Warning::page).toList());
        assertEquals(1, report.tableCount());
        assertEquals(2, report.imagePlaceholderCount());
    }
}
