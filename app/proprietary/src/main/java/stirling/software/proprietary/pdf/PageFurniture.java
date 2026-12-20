package stirling.software.proprietary.pdf;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Conservative document-level detector for page furniture: repeated running headers/footers, page
 * numbers and running titles combined with page numbers. Only lines in narrow top/bottom bands that
 * repeat across pages are removed, so body text, headings and table rows stay in the content
 * stream.
 */
final class PageFurniture {

    private PageFurniture() {}

    /** One page's assembled lines and page height in points. */
    record Page(List<Line> lines, float height) {}

    /** Filtered lines per page plus every furniture line that was removed. */
    record Result(List<List<Line>> pages, List<Furniture> removed) {

        List<Line> lines(int pageIndex) {
            return pages.get(pageIndex);
        }

        int removedCount() {
            return removed.size();
        }
    }

    /** Fraction of page height treated as the top/bottom edge band. */
    private static final float EDGE_BAND = 0.07f;

    /** Narrower band for single-page documents, where repetition cannot corroborate a match. */
    private static final float SINGLE_PAGE_EDGE = 0.06f;

    private static final float MIN_REPEAT_FRACTION = 1f / 3f;
    private static final int MIN_REPEAT_PAGES = 2;
    private static final int MAX_FURNITURE_WORDS = 16;
    private static final int MAX_FURNITURE_CHARS = 160;
    private static final int MAX_PAGE_DIGITS = 4;

    private static final int FLAGS = Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE;

    private static final String PAGE_COUNT = "\\d{1," + MAX_PAGE_DIGITS + "}";
    private static final String PAGE_WORD =
            "(?:page|pg\\.?|p\\.?)\\s*" + PAGE_COUNT + "(?:\\s*(?:of|/)\\s*" + PAGE_COUNT + ")?";
    private static final String PAGE_FRACTION = PAGE_COUNT + "\\s*(?:of|/)\\s*" + PAGE_COUNT;
    private static final String PAGE_PHRASE = "(?:" + PAGE_WORD + "|" + PAGE_FRACTION + ")";
    private static final String SEPARATOR = "\\s*[|•·–—-]\\s*";

    private static final Pattern PAGE_ONLY =
            Pattern.compile(
                    "^(?:" + PAGE_WORD + "|" + PAGE_FRACTION + "|" + PAGE_COUNT + ")$", FLAGS);

    private static final Pattern DELIMITED_SUFFIX =
            Pattern.compile(
                    "^(?<title>.+?)"
                            + SEPARATOR
                            + "(?<num>"
                            + PAGE_PHRASE
                            + "|"
                            + PAGE_COUNT
                            + ")$",
                    FLAGS);
    private static final Pattern DELIMITED_PREFIX =
            Pattern.compile(
                    "^(?<num>" + PAGE_PHRASE + "|" + PAGE_COUNT + ")" + SEPARATOR + "(?<title>.+)$",
                    FLAGS);
    private static final Pattern EXPLICIT_SUFFIX =
            Pattern.compile("^(?<title>.+?)\\s+(?<num>" + PAGE_PHRASE + ")$", FLAGS);
    private static final Pattern EXPLICIT_PREFIX =
            Pattern.compile("^(?<num>" + PAGE_PHRASE + ")\\s+(?<title>.+)$", FLAGS);
    private static final Pattern BARE_SUFFIX =
            Pattern.compile("^(?<title>.+?)\\s+(?<num>" + PAGE_COUNT + ")$", FLAGS);
    private static final Pattern BARE_PREFIX =
            Pattern.compile("^(?<num>" + PAGE_COUNT + ")\\s+(?<title>.+)$", FLAGS);

    private record Parsed(Furniture.Kind kind, String key) {}

    private record Candidate(
            int pageIndex, Furniture.Band band, Furniture.Kind kind, Line line, String key) {}

    /**
     * Removes furniture lines from each page. {@code pages} must be in document order; a page with
     * zero height is left untouched because its bands cannot be located.
     */
    static Result detect(List<Page> pages) {
        if (pages.isEmpty()) {
            return new Result(List.of(), List.of());
        }
        int pageCount = pages.size();
        List<Candidate> candidates = new ArrayList<>();
        Map<String, Set<Integer>> pagesByKey = new HashMap<>();

        for (int pageIndex = 0; pageIndex < pageCount; pageIndex++) {
            Page page = pages.get(pageIndex);
            if (page == null || page.height() <= 0f) {
                continue;
            }
            for (Line line : page.lines()) {
                if (!isCandidateShape(line)) {
                    continue;
                }
                Furniture.Band band = bandOf(line, page.height());
                if (band == null) {
                    continue;
                }
                Parsed parsed = parse(line);
                if (parsed.kind() == Furniture.Kind.RUNNING_TITLE
                        && TableFinder.wordGroups(List.of(line)) >= 2) {
                    continue;
                }
                String key = band.name() + "|" + parsed.key();
                candidates.add(new Candidate(pageIndex, band, parsed.kind(), line, key));
                pagesByKey.computeIfAbsent(key, ignored -> new HashSet<>()).add(pageIndex);
            }
        }

        int requiredPages =
                Math.max(MIN_REPEAT_PAGES, (int) Math.ceil(pageCount * MIN_REPEAT_FRACTION));

        List<Furniture> removed = new ArrayList<>();
        List<Set<Line>> removedByPage = new ArrayList<>(pageCount);
        for (int i = 0; i < pageCount; i++) {
            removedByPage.add(Collections.newSetFromMap(new IdentityHashMap<>()));
        }
        for (Candidate candidate : candidates) {
            boolean drop;
            if (pageCount == 1) {
                drop =
                        candidate.kind() == Furniture.Kind.PAGE_NUMBER
                                && inSinglePageEdge(
                                        candidate.line(),
                                        pages.get(candidate.pageIndex()).height());
            } else {
                drop = pagesByKey.get(candidate.key()).size() >= requiredPages;
            }
            if (drop && removedByPage.get(candidate.pageIndex()).add(candidate.line())) {
                removed.add(
                        new Furniture(
                                candidate.pageIndex(),
                                candidate.band(),
                                candidate.kind(),
                                candidate.line()));
            }
        }

        List<List<Line>> keptPages = new ArrayList<>(pageCount);
        for (int pageIndex = 0; pageIndex < pageCount; pageIndex++) {
            Page page = pages.get(pageIndex);
            if (page == null) {
                keptPages.add(List.of());
                continue;
            }
            Set<Line> removedLines = removedByPage.get(pageIndex);
            if (removedLines.isEmpty()) {
                keptPages.add(List.copyOf(page.lines()));
                continue;
            }
            List<Line> kept = new ArrayList<>();
            for (Line line : page.lines()) {
                if (!removedLines.contains(line)) {
                    kept.add(line);
                }
            }
            keptPages.add(List.copyOf(kept));
        }
        return new Result(List.copyOf(keptPages), List.copyOf(removed));
    }

    private static boolean isCandidateShape(Line line) {
        if (line.synthetic) {
            return false;
        }
        String text = MarkdownText.normaliseSpace(line.text);
        return !text.isEmpty()
                && text.length() <= MAX_FURNITURE_CHARS
                && MarkdownText.wordCount(text) <= MAX_FURNITURE_WORDS;
    }

    private static Furniture.Band bandOf(Line line, float height) {
        float centre = line.centreY();
        if (centre >= height * (1f - EDGE_BAND)) {
            return Furniture.Band.TOP;
        }
        if (centre <= height * EDGE_BAND) {
            return Furniture.Band.BOTTOM;
        }
        return null;
    }

    private static boolean inSinglePageEdge(Line line, float height) {
        float centre = line.centreY();
        return centre >= height * (1f - SINGLE_PAGE_EDGE) || centre <= height * SINGLE_PAGE_EDGE;
    }

    private static Parsed parse(Line line) {
        String text = MarkdownText.normaliseSpace(line.text);
        String undecorated = stripEdgeDecorations(text);
        if (PAGE_ONLY.matcher(undecorated).matches()) {
            return new Parsed(Furniture.Kind.PAGE_NUMBER, "pagenum");
        }
        Parsed delimited = matchTitle(text, DELIMITED_SUFFIX, DELIMITED_PREFIX, false);
        if (delimited != null) {
            return delimited;
        }
        Parsed explicit = matchTitle(text, EXPLICIT_SUFFIX, EXPLICIT_PREFIX, false);
        if (explicit != null) {
            return explicit;
        }
        Parsed bare = matchTitle(text, BARE_SUFFIX, BARE_PREFIX, true);
        if (bare != null) {
            return bare;
        }
        return new Parsed(Furniture.Kind.RUNNING_TITLE, "text:" + text);
    }

    private static Parsed matchTitle(
            String text, Pattern suffix, Pattern prefix, boolean requireLongTitle) {
        Parsed parsed = matchTitle(suffix, text, requireLongTitle);
        return parsed != null ? parsed : matchTitle(prefix, text, requireLongTitle);
    }

    private static Parsed matchTitle(Pattern pattern, String text, boolean requireLongTitle) {
        Matcher matcher = pattern.matcher(text);
        if (!matcher.matches()) {
            return null;
        }
        String title = MarkdownText.normaliseSpace(matcher.group("title"));
        if (title.isEmpty() || !hasLetter(title)) {
            return null;
        }
        // A bare number with a one-word prefix is indistinguishable from numbered headings such as
        // "Chapter 1"; only accept it when the title carries more than one word.
        if (requireLongTitle && MarkdownText.wordCount(title) < 2) {
            return null;
        }
        return new Parsed(Furniture.Kind.TITLE_WITH_PAGE_NUMBER, "title:" + title + "|{page}");
    }

    private static String stripEdgeDecorations(String text) {
        int start = 0;
        int end = text.length();
        while (start < end && isEdgeDecoration(text.charAt(start))) {
            start++;
        }
        while (end > start && isEdgeDecoration(text.charAt(end - 1))) {
            end--;
        }
        return text.substring(start, end).strip();
    }

    private static boolean isEdgeDecoration(char c) {
        return Character.isWhitespace(c)
                || c == '-'
                || c == '–'
                || c == '—'
                || c == '~'
                || c == '|'
                || c == '·'
                || c == '•'
                || c == '('
                || c == ')'
                || c == '['
                || c == ']'
                || c == '{'
                || c == '}';
    }

    private static boolean hasLetter(String text) {
        for (int i = 0; i < text.length(); i++) {
            if (Character.isLetter(text.charAt(i))) {
                return true;
            }
        }
        return false;
    }
}
