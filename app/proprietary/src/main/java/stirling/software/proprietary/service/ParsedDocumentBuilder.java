package stirling.software.proprietary.service;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import stirling.software.common.pdf.MarkdownBlock;
import stirling.software.common.pdf.MarkdownBlocks;
import stirling.software.proprietary.model.docparse.ParsedBlock;
import stirling.software.proprietary.model.docparse.ParsedDocument;
import stirling.software.proprietary.model.docparse.ParsedLink;
import stirling.software.proprietary.model.docparse.ParsedTable;

/**
 * Builds the typed {@link ParsedDocument} projection over the existing Markdown block stream. The
 * raw Markdown is never rewritten, so consumers that need lossless round-tripping can ignore all
 * derived fields and reconstruct the original export.
 */
public final class ParsedDocumentBuilder {

    private static final String[] BLOCK_TYPE_ORDER = {
        ParsedBlock.TYPE_HEADING,
        ParsedBlock.TYPE_PARAGRAPH,
        ParsedBlock.TYPE_LIST,
        ParsedBlock.TYPE_TABLE,
        ParsedBlock.TYPE_CODE,
        ParsedBlock.TYPE_IMAGE
    };

    private static final Pattern LIST_ITEM =
            Pattern.compile("(?m)^([ \\t]*)(?:[-+*]|\\d+[.)])\\s+\\S");

    private static final Pattern LINK =
            Pattern.compile("(?<!!)\\[([^\\]]+)]\\(([^)\\s]+)(?:\\s+\"[^\"]*\")?\\)");

    private static final Pattern TABLE_DELIMITER_CELL = Pattern.compile("^:?-{3,}:?$");

    private ParsedDocumentBuilder() {}

    public static ParsedDocument build(String source, int sourcePages, List<MarkdownBlock> blocks) {
        List<ParsedBlock> parsed = new ArrayList<>(blocks.size());
        Map<String, Integer> counts = new LinkedHashMap<>();
        for (String type : BLOCK_TYPE_ORDER) {
            counts.put(type, 0);
        }
        Set<Integer> pages = new TreeSet<>();
        int index = 0;
        for (MarkdownBlock block : blocks) {
            String markdown = block.markdown();
            ParsedTable table = parseTable(markdown);
            String type = blockType(markdown, table);
            Integer headingLevel =
                    ParsedBlock.TYPE_HEADING.equals(type)
                            ? MarkdownBlocks.headingLevel(markdown)
                            : null;
            Integer listLevel = ParsedBlock.TYPE_LIST.equals(type) ? listLevel(markdown) : null;
            String codeLanguage =
                    ParsedBlock.TYPE_CODE.equals(type) ? codeLanguage(markdown) : null;
            parsed.add(
                    new ParsedBlock(
                            index++,
                            type,
                            markdown,
                            block.pageStart(),
                            block.pageEnd(),
                            block.headingPath(),
                            headingLevel,
                            listLevel,
                            codeLanguage,
                            extractLinks(markdown),
                            table));
            counts.merge(type, 1, Integer::sum);
            for (int page = block.pageStart(); page <= block.pageEnd(); page++) {
                pages.add(page);
            }
        }
        counts.entrySet().removeIf(entry -> entry.getValue() == 0);
        return new ParsedDocument(
                ParsedDocument.SCHEMA_VERSION, source, sourcePages, pages.size(), parsed, counts);
    }

    private static String blockType(String markdown, ParsedTable table) {
        String stripped = markdown.stripLeading();
        if (stripped.startsWith("```") || stripped.startsWith("~~~")) {
            return ParsedBlock.TYPE_CODE;
        }
        if (MarkdownBlocks.headingLevel(markdown) > 0) {
            return ParsedBlock.TYPE_HEADING;
        }
        if (table != null) {
            return ParsedBlock.TYPE_TABLE;
        }
        if (MarkdownBlocks.isImagePlaceholder(markdown)) {
            return ParsedBlock.TYPE_IMAGE;
        }
        if (LIST_ITEM.matcher(markdown).find()) {
            return ParsedBlock.TYPE_LIST;
        }
        return ParsedBlock.TYPE_PARAGRAPH;
    }

    private static String codeLanguage(String markdown) {
        String first = markdown.stripLeading().lines().findFirst().orElse("").strip();
        if (!(first.startsWith("```") || first.startsWith("~~~"))) {
            return null;
        }
        String fence = first.substring(0, 3);
        String info = first.substring(3).strip();
        if (info.isEmpty()) {
            return null;
        }
        int end = 0;
        while (end < info.length()
                && !Character.isWhitespace(info.charAt(end))
                && info.charAt(end) != '{'
                && info.charAt(end) != fence.charAt(0)) {
            end++;
        }
        return end == 0 ? null : info.substring(0, end);
    }

    private static Integer listLevel(String markdown) {
        Matcher matcher = LIST_ITEM.matcher(markdown);
        if (!matcher.find()) {
            return null;
        }
        String indent = matcher.group(1).replace("\t", "  ");
        return 1 + indent.length() / 2;
    }

    private static ParsedTable parseTable(String markdown) {
        List<String> lines =
                markdown.lines().map(String::strip).filter(line -> !line.isEmpty()).toList();
        if (lines.size() < 2) {
            return null;
        }
        for (String line : lines) {
            if (!line.contains("|")) {
                return null;
            }
        }
        List<String> header = splitRow(lines.getFirst());
        if (header.isEmpty() || !isDelimiterRow(lines.get(1))) {
            return null;
        }
        List<String> delimiter = splitRow(lines.get(1));
        int columns = Math.max(header.size(), delimiter.size());
        List<String> paddedHeader = pad(header, columns);
        List<List<String>> rows = new ArrayList<>();
        for (int i = 2; i < lines.size(); i++) {
            rows.add(pad(splitRow(lines.get(i)), columns));
        }
        return new ParsedTable(paddedHeader, rows);
    }

    private static boolean isDelimiterRow(String line) {
        List<String> cells = splitRow(line);
        if (cells.isEmpty()) {
            return false;
        }
        for (String cell : cells) {
            if (!TABLE_DELIMITER_CELL.matcher(cell).matches()) {
                return false;
            }
        }
        return true;
    }

    private static List<String> splitRow(String line) {
        String trimmed = line.strip();
        if (trimmed.startsWith("|")) {
            trimmed = trimmed.substring(1);
        }
        if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        List<String> cells = new ArrayList<>();
        StringBuilder cell = new StringBuilder();
        boolean escaped = false;
        for (int i = 0; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (escaped) {
                cell.append(c);
                escaped = false;
            } else if (c == '\\') {
                escaped = true;
                cell.append(c);
            } else if (c == '|') {
                cells.add(cell.toString().strip());
                cell.setLength(0);
            } else {
                cell.append(c);
            }
        }
        cells.add(cell.toString().strip());
        return cells;
    }

    private static List<String> pad(List<String> cells, int columns) {
        if (cells.size() >= columns) {
            return List.copyOf(cells);
        }
        List<String> padded = new ArrayList<>(cells);
        while (padded.size() < columns) {
            padded.add("");
        }
        return List.copyOf(padded);
    }

    private static List<ParsedLink> extractLinks(String markdown) {
        Matcher matcher = LINK.matcher(markdown);
        List<ParsedLink> links = new ArrayList<>();
        while (matcher.find()) {
            links.add(new ParsedLink(matcher.group(1), matcher.group(2)));
        }
        return links;
    }
}
