package stirling.software.proprietary.model.docparse;

import java.util.List;

/**
 * Deterministic parse-quality summary for an ingest outcome. There is no confidence score: {@link
 * Status#PARTIAL} means at least one warning was emitted or extraction was truncated. Failed
 * ingests throw before an outcome exists, so they produce no report.
 */
public record ParseQualityReport(
        Status status,
        int sourcePages,
        int coveredPages,
        int blockCount,
        int textCharacters,
        int headingCount,
        int tableCount,
        int linkCount,
        int imagePlaceholderCount,
        List<Warning> warnings) {

    public ParseQualityReport {
        warnings = warnings == null ? List.of() : List.copyOf(warnings);
    }

    public enum Status {
        COMPLETE,
        PARTIAL
    }

    public enum Severity {
        INFO,
        WARNING
    }

    public enum WarningCode {
        TRUNCATED,
        MISSING_PAGE,
        IMAGE_ONLY_PAGE,
        LOW_TEXT_PAGE
    }

    /**
     * One parse-quality finding. {@code page} is 1-based and null for whole-document findings such
     * as truncation.
     */
    public record Warning(WarningCode code, Severity severity, String message, Integer page) {}
}
