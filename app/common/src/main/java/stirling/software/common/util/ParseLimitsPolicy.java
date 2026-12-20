package stirling.software.common.util;

import stirling.software.common.model.ApplicationProperties;

/**
 * Hard safety limits shared by document parsers. A document over a limit is rejected rather than
 * partially parsed; {@code aiEngine.limits} still controls how much indexed output is truncated.
 * Non-positive configuration values fall back to the defaults, so a bad setting cannot disable the
 * guard.
 */
public final class ParseLimitsPolicy {

    private static final long DEFAULT_MAX_INPUT_BYTES = 100L * 1024 * 1024;
    private static final int DEFAULT_MAX_PAGES = 1000;
    private static final int DEFAULT_MAX_BLOCKS = 10_000;
    private static final long DEFAULT_MAX_EXTRACTED_CHARACTERS = 2_000_000L;

    private ParseLimitsPolicy() {}

    public enum Kind {
        INPUT_BYTES("parseLimits.maxInputBytes"),
        PAGES("parseLimits.maxPages"),
        BLOCKS("parseLimits.maxBlocks"),
        CHARACTERS("parseLimits.maxExtractedCharacters");

        private final String setting;

        Kind(String setting) {
            this.setting = setting;
        }

        public String setting() {
            return setting;
        }
    }

    public record Limits(
            long maxInputBytes, int maxPages, int maxBlocks, long maxExtractedCharacters) {}

    /** Thrown when a parser input exceeds the shared hard safety envelope. */
    public static class ParseLimitExceededException extends IllegalArgumentException {
        private final Kind kind;
        private final long actual;
        private final long limit;

        ParseLimitExceededException(Kind kind, long actual, long limit) {
            super(
                    kind.setting()
                            + " allows at most "
                            + limit
                            + unit(kind)
                            + ", but the document has "
                            + actual
                            + unit(kind)
                            + "; raise "
                            + kind.setting()
                            + " to allow larger documents");
            this.kind = kind;
            this.actual = actual;
            this.limit = limit;
        }

        private static String unit(Kind kind) {
            return switch (kind) {
                case INPUT_BYTES -> " bytes";
                case PAGES -> " pages";
                case BLOCKS -> " blocks";
                case CHARACTERS -> " characters";
            };
        }

        public Kind kind() {
            return kind;
        }

        public long actual() {
            return actual;
        }

        public long limit() {
            return limit;
        }
    }

    public static Limits effective(ApplicationProperties.ParseLimits config) {
        if (config == null) {
            return new Limits(
                    DEFAULT_MAX_INPUT_BYTES,
                    DEFAULT_MAX_PAGES,
                    DEFAULT_MAX_BLOCKS,
                    DEFAULT_MAX_EXTRACTED_CHARACTERS);
        }
        return new Limits(
                positiveOrDefault(config.getMaxInputBytes(), DEFAULT_MAX_INPUT_BYTES),
                positiveOrDefault(config.getMaxPages(), DEFAULT_MAX_PAGES),
                positiveOrDefault(config.getMaxBlocks(), DEFAULT_MAX_BLOCKS),
                positiveOrDefault(
                        config.getMaxExtractedCharacters(), DEFAULT_MAX_EXTRACTED_CHARACTERS));
    }

    public static void requireWithinInputBytes(long actualBytes, Limits limits) {
        requireAtMost(Kind.INPUT_BYTES, actualBytes, limits.maxInputBytes());
    }

    public static void requireWithinPages(int actualPages, Limits limits) {
        requireAtMost(Kind.PAGES, actualPages, limits.maxPages());
    }

    public static void requireWithinBlocks(int actualBlocks, Limits limits) {
        requireAtMost(Kind.BLOCKS, actualBlocks, limits.maxBlocks());
    }

    public static void requireWithinCharacters(long actualCharacters, Limits limits) {
        requireAtMost(Kind.CHARACTERS, actualCharacters, limits.maxExtractedCharacters());
    }

    private static void requireAtMost(Kind kind, long actual, long limit) {
        if (actual > limit) {
            throw new ParseLimitExceededException(kind, actual, limit);
        }
    }

    private static long positiveOrDefault(long value, long fallback) {
        return value > 0 ? value : fallback;
    }

    private static int positiveOrDefault(int value, int fallback) {
        return value > 0 ? value : fallback;
    }
}
