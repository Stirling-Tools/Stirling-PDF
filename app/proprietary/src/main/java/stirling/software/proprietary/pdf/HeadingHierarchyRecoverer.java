package stirling.software.proprietary.pdf;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;

import stirling.software.common.pdf.MarkdownBlock;
import stirling.software.common.pdf.MarkdownBlocks;
import stirling.software.jpdfium.doc.Bookmark;

/**
 * Assigns final Markdown heading levels from the PDF outline, heading numbering and, when those do
 * not decide a hierarchy, typographic style. Non-heading content is carried through unchanged.
 */
final class HeadingHierarchyRecoverer {

    private HeadingHierarchyRecoverer() {}

    static final int DEFAULT_MAX_LEVEL = 6;

    private static final int MAX_OUTLINE_DEPTH = 32;

    private static final Pattern NON_ALNUM = Pattern.compile("[^\\p{L}\\p{N}]+");

    private static final double FUZZY_THRESHOLD = 0.90;

    private static final int FUZZY_MIN_CHARS = 8;

    /** A detected heading with its typography and the page it appeared on. */
    record HeadingCandidate(String text, int page, int rawLevel, HeadingDetector.Style style) {}

    private record OutlineEntry(String title, int page, int depth) {}

    private record StyleKey(int sizeBucket, boolean bold, boolean italic, boolean allCaps) {}

    private record NumberedKey(int rankIndex, int styleTier) implements Comparable<NumberedKey> {
        @Override
        public int compareTo(NumberedKey other) {
            int c = Integer.compare(rankIndex, other.rankIndex);
            return c != 0 ? c : Integer.compare(styleTier, other.styleTier);
        }
    }

    private static final class LevelNode {
        final NumberedKey numberedKey;
        final int styleTier;
        int level;

        LevelNode(NumberedKey numberedKey, int styleTier) {
            this.numberedKey = numberedKey;
            this.styleTier = styleTier;
        }
    }

    /** Recovers heading levels for a converted document and rewrites only the ATX prefixes. */
    static List<MarkdownBlock> recover(List<Element> elements, List<Bookmark> bookmarks) {
        return recover(elements, bookmarks, DEFAULT_MAX_LEVEL);
    }

    static List<MarkdownBlock> recover(
            List<Element> elements, List<Bookmark> bookmarks, int maxLevel) {
        List<HeadingCandidate> headings = new ArrayList<>();
        List<Integer> headingElementIndexes = new ArrayList<>();
        for (int i = 0; i < elements.size(); i++) {
            Element element = elements.get(i);
            if (element.value() instanceof TableBlock) {
                continue;
            }
            String markdown = (String) element.value();
            if (markdown == null) {
                continue;
            }
            int level = MarkdownBlocks.headingLevel(markdown);
            if (level <= 0) {
                continue;
            }
            String text = MarkdownBlocks.unescape(markdown.substring(level + 1)).strip();
            headings.add(
                    new HeadingCandidate(text, element.pageStart(), level, element.headingStyle()));
            headingElementIndexes.add(i);
        }
        int[] levels = assignLevels(headings, bookmarks, Map.of(), maxLevel);
        Map<Integer, Integer> levelByElement = new HashMap<>();
        for (int i = 0; i < headingElementIndexes.size(); i++) {
            levelByElement.put(headingElementIndexes.get(i), levels[i]);
        }

        List<MarkdownBlock> blocks = new ArrayList<>(elements.size());
        for (int i = 0; i < elements.size(); i++) {
            Element element = elements.get(i);
            String markdown =
                    element.value() instanceof TableBlock tb
                            ? tb.render()
                            : (String) element.value();
            Integer recovered = levelByElement.get(i);
            if (recovered != null) {
                int rawLevel = MarkdownBlocks.headingLevel(markdown);
                markdown = "#".repeat(recovered) + " " + markdown.substring(rawLevel + 1);
            }
            blocks.add(new MarkdownBlock(markdown, element.pageStart(), element.pageEnd()));
        }
        return blocks;
    }

    static int[] assignLevels(
            List<HeadingCandidate> headings, List<Bookmark> bookmarks, int maxLevel) {
        return assignLevels(headings, bookmarks, Map.of(), maxLevel);
    }

    /**
     * Levels are 1-based and capped at {@code maxLevel}. Outline-matched headings take the outline
     * depth; otherwise numbering assigns relative ranks with style breaking ties and placing
     * unnumbered headings; a document with no numbering falls back to style tiers.
     */
    static int[] assignLevels(
            List<HeadingCandidate> headings,
            List<Bookmark> bookmarks,
            Map<String, Integer> customKeywords,
            int maxLevel) {
        int count = headings.size();
        int[] levels = new int[count];
        if (count == 0) {
            return levels;
        }
        int cap = Math.max(1, Math.min(6, maxLevel));
        int[] styleTiers = styleTiers(headings);
        Set<Integer> numberedRanks = new TreeSet<>();
        int[] numberedRank = new int[count];
        for (int i = 0; i < count; i++) {
            HeadingNumbering.Token token =
                    HeadingNumbering.parse(headings.get(i).text(), customKeywords);
            if (token != null) {
                numberedRank[i] = token.rank();
                numberedRanks.add(token.rank());
            }
        }

        if (numberedRanks.isEmpty()) {
            for (int i = 0; i < count; i++) {
                levels[i] = Math.min(cap, styleTiers[i]);
            }
        } else {
            assignNumberedAndUnnumbered(numberedRank, numberedRanks, styleTiers, levels, cap);
        }

        List<OutlineEntry> outline = flattenBookmarks(bookmarks);
        int[] outlineLevels = matchBookmarks(headings, outline, customKeywords, cap);
        for (int i = 0; i < count; i++) {
            if (outlineLevels[i] > 0) {
                levels[i] = outlineLevels[i];
            }
            levels[i] = Math.max(1, Math.min(cap, levels[i]));
        }
        return levels;
    }

    private static void assignNumberedAndUnnumbered(
            int[] numberedRank,
            Set<Integer> numberedRanks,
            int[] styleTiers,
            int[] levels,
            int cap) {
        Map<Integer, Integer> rankIndex = new HashMap<>();
        int nextRank = 0;
        for (int rank : numberedRanks) {
            rankIndex.put(rank, nextRank++);
        }

        Set<NumberedKey> numberedKeys = new TreeSet<>();
        for (int i = 0; i < numberedRank.length; i++) {
            if (numberedRank[i] > 0) {
                numberedKeys.add(new NumberedKey(rankIndex.get(numberedRank[i]), styleTiers[i]));
            }
        }
        List<LevelNode> nodes = new ArrayList<>();
        Map<NumberedKey, LevelNode> numberedNodes = new HashMap<>();
        for (NumberedKey key : numberedKeys) {
            LevelNode node = new LevelNode(key, key.styleTier());
            nodes.add(node);
            numberedNodes.put(key, node);
        }

        Set<Integer> unnumberedTiers = new TreeSet<>();
        for (int i = 0; i < numberedRank.length; i++) {
            if (numberedRank[i] == 0) {
                unnumberedTiers.add(styleTiers[i]);
            }
        }
        Map<Integer, LevelNode> unnumberedNodes = new HashMap<>();
        for (int tier : unnumberedTiers) {
            LevelNode sameTier = firstNodeWithTier(nodes, tier);
            if (sameTier != null) {
                unnumberedNodes.put(tier, sameTier);
                continue;
            }
            int insertAt = 0;
            while (insertAt < nodes.size() && nodes.get(insertAt).styleTier < tier) {
                insertAt++;
            }
            LevelNode node = new LevelNode(null, tier);
            nodes.add(insertAt, node);
            unnumberedNodes.put(tier, node);
        }

        for (int i = 0; i < nodes.size(); i++) {
            nodes.get(i).level = Math.min(cap, i + 1);
        }
        for (int i = 0; i < numberedRank.length; i++) {
            if (numberedRank[i] > 0) {
                NumberedKey key = new NumberedKey(rankIndex.get(numberedRank[i]), styleTiers[i]);
                levels[i] = numberedNodes.get(key).level;
            } else {
                levels[i] = unnumberedNodes.get(styleTiers[i]).level;
            }
        }
    }

    private static LevelNode firstNodeWithTier(List<LevelNode> nodes, int tier) {
        for (LevelNode node : nodes) {
            if (node.numberedKey != null && node.styleTier == tier) {
                return node;
            }
        }
        return null;
    }

    private static int[] styleTiers(List<HeadingCandidate> headings) {
        List<StyleKey> keys = new ArrayList<>(headings.size());
        for (HeadingCandidate heading : headings) {
            keys.add(styleKey(heading));
        }
        List<StyleKey> distinct = new ArrayList<>(new HashSet<>(keys));
        distinct.sort(
                (a, b) -> {
                    int c = Integer.compare(b.sizeBucket(), a.sizeBucket());
                    if (c != 0) {
                        return c;
                    }
                    c = Boolean.compare(b.bold(), a.bold());
                    if (c != 0) {
                        return c;
                    }
                    c = Boolean.compare(b.italic(), a.italic());
                    if (c != 0) {
                        return c;
                    }
                    return Boolean.compare(b.allCaps(), a.allCaps());
                });
        Map<StyleKey, Integer> tiers = new HashMap<>();
        for (int i = 0; i < distinct.size(); i++) {
            tiers.put(distinct.get(i), i + 1);
        }
        int[] result = new int[headings.size()];
        for (int i = 0; i < headings.size(); i++) {
            result[i] = tiers.get(keys.get(i));
        }
        return result;
    }

    private static StyleKey styleKey(HeadingCandidate heading) {
        HeadingDetector.Style style = heading.style();
        if (style == null) {
            return new StyleKey(
                    100 - heading.rawLevel() * 10, heading.rawLevel() <= 2, false, false);
        }
        float ratio = style.sizeRatio() > 0f ? style.sizeRatio() : 1f;
        return new StyleKey(Math.round(ratio * 20f), style.bold(), style.italic(), style.allCaps());
    }

    private static List<OutlineEntry> flattenBookmarks(List<Bookmark> bookmarks) {
        List<OutlineEntry> out = new ArrayList<>();
        collectBookmarks(bookmarks, 0, out);
        return out;
    }

    private static void collectBookmarks(
            List<Bookmark> bookmarks, int depth, List<OutlineEntry> out) {
        if (bookmarks == null || depth > MAX_OUTLINE_DEPTH) {
            return;
        }
        for (Bookmark bookmark : bookmarks) {
            if (bookmark == null) {
                continue;
            }
            boolean external =
                    (bookmark.uri() != null && bookmark.uri().isPresent())
                            || (bookmark.filePath() != null && bookmark.filePath().isPresent());
            if (!external) {
                String title = bookmark.title() == null ? "" : bookmark.title();
                int page = bookmark.pageIndex() >= 0 ? bookmark.pageIndex() + 1 : 0;
                out.add(new OutlineEntry(title, page, depth));
            }
            collectBookmarks(bookmark.children(), depth + 1, out);
        }
    }

    private static int[] matchBookmarks(
            List<HeadingCandidate> headings,
            List<OutlineEntry> outline,
            Map<String, Integer> customKeywords,
            int cap) {
        int[] levels = new int[headings.size()];
        if (outline.isEmpty()) {
            return levels;
        }
        boolean[] used = new boolean[outline.size()];
        for (int i = 0; i < headings.size(); i++) {
            HeadingCandidate heading = headings.get(i);
            String full = normalize(heading.text());
            String stripped = normalize(stripNumbering(heading.text(), customKeywords));
            if (full.isEmpty() && stripped.isEmpty()) {
                continue;
            }
            int bestIndex = -1;
            int bestKind = 0;
            double bestScore = 0d;
            for (int j = 0; j < outline.size(); j++) {
                if (used[j]) {
                    continue;
                }
                OutlineEntry entry = outline.get(j);
                if (!pageCompatible(entry.page(), heading.page())) {
                    continue;
                }
                String outlineFull = normalize(entry.title());
                if (outlineFull.isEmpty()) {
                    continue;
                }
                String outlineStripped = normalize(stripNumbering(entry.title(), customKeywords));
                int kind = 0;
                double score = 0d;
                if (!full.isEmpty() && full.equals(outlineFull)) {
                    kind = 3;
                    score = 1d;
                } else if (!stripped.isEmpty() && stripped.equals(outlineFull)) {
                    kind = 2;
                    score = 0.98d;
                } else if (!stripped.isEmpty() && stripped.equals(outlineStripped)) {
                    kind = 2;
                    score = 0.97d;
                } else {
                    String left = stripped.isEmpty() ? full : stripped;
                    String right = outlineStripped.isEmpty() ? outlineFull : outlineStripped;
                    double similarity = similarity(left, right);
                    if (similarity >= FUZZY_THRESHOLD
                            && Math.max(left.length(), right.length()) >= FUZZY_MIN_CHARS) {
                        kind = 1;
                        score = similarity;
                    }
                }
                if (kind > 0 && (kind > bestKind || (kind == bestKind && score > bestScore))) {
                    bestIndex = j;
                    bestKind = kind;
                    bestScore = score;
                }
            }
            if (bestIndex >= 0) {
                used[bestIndex] = true;
                levels[i] = Math.min(cap, outline.get(bestIndex).depth() + 1);
            }
        }
        return levels;
    }

    private static boolean pageCompatible(int bookmarkPage, int headingPage) {
        return bookmarkPage <= 0 || headingPage <= 0 || bookmarkPage == headingPage;
    }

    private static String stripNumbering(String text, Map<String, Integer> customKeywords) {
        HeadingNumbering.Token token = HeadingNumbering.parse(text, customKeywords);
        return token == null
                ? text.strip()
                : text.stripLeading().substring(token.remainderOffset());
    }

    private static String normalize(String text) {
        if (text == null) {
            return "";
        }
        String value = Normalizer.normalize(text, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        return NON_ALNUM.matcher(value).replaceAll(" ").strip().replaceAll(" +", " ");
    }

    private static double similarity(String left, String right) {
        if (left.equals(right)) {
            return 1d;
        }
        int max = Math.max(left.length(), right.length());
        if (max == 0) {
            return 1d;
        }
        return 1d - (double) levenshtein(left, right) / max;
    }

    private static int levenshtein(String a, String b) {
        int[] previous = new int[b.length() + 1];
        int[] current = new int[b.length() + 1];
        for (int j = 0; j <= b.length(); j++) {
            previous[j] = j;
        }
        for (int i = 1; i <= a.length(); i++) {
            current[0] = i;
            for (int j = 1; j <= b.length(); j++) {
                int cost = a.charAt(i - 1) == b.charAt(j - 1) ? 0 : 1;
                current[j] =
                        Math.min(
                                Math.min(current[j - 1] + 1, previous[j] + 1),
                                previous[j - 1] + cost);
            }
            int[] swap = previous;
            previous = current;
            current = swap;
        }
        return previous[b.length()];
    }
}
