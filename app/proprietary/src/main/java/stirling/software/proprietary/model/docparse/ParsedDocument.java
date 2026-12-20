package stirling.software.proprietary.model.docparse;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import stirling.software.common.pdf.MarkdownBlocks;

/**
 * Versioned, lossless JSON representation of a DocParse conversion. {@link #blocks()} keeps each
 * block's original Markdown alongside its typed view, so {@link #toMarkdown()} reproduces the
 * extraction byte-for-byte.
 */
public record ParsedDocument(
        String schemaVersion,
        String source,
        int sourcePages,
        int coveredPages,
        List<ParsedBlock> blocks,
        Map<String, Integer> blockCounts) {

    public static final String SCHEMA_VERSION = "1.0";

    public ParsedDocument {
        blocks = blocks == null ? List.of() : List.copyOf(blocks);
        blockCounts =
                blockCounts == null
                        ? Map.of()
                        : java.util.Collections.unmodifiableMap(new LinkedHashMap<>(blockCounts));
    }

    public String toMarkdown() {
        return String.join(
                MarkdownBlocks.SEPARATOR, blocks.stream().map(ParsedBlock::markdown).toList());
    }
}
