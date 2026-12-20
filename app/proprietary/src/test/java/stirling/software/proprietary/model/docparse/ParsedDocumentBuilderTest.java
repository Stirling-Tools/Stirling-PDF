package stirling.software.proprietary.model.docparse;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.util.List;

import org.junit.jupiter.api.Test;

import stirling.software.common.pdf.MarkdownBlock;
import stirling.software.common.pdf.MarkdownBlocks;
import stirling.software.proprietary.service.ParsedDocumentBuilder;

import tools.jackson.databind.json.JsonMapper;

class ParsedDocumentBuilderTest {

    private final JsonMapper mapper = JsonMapper.builder().build();

    private static final List<MarkdownBlock> BLOCKS =
            List.of(
                    new MarkdownBlock("# Invoice", 1, 1, List.of("Invoice")),
                    new MarkdownBlock(
                            "Pay [Alice](https://example.test/a) or [Bob](https://example.test/b).",
                            1,
                            1,
                            List.of("Invoice")),
                    new MarkdownBlock(
                            "| Item | Qty |\n"
                                    + "| --- | --- |\n"
                                    + "| Widget | 2 |\n"
                                    + "| Gadget | 3 |",
                            1,
                            2,
                            List.of("Invoice")),
                    new MarkdownBlock("- one\n- two", 2, 2, List.of("Invoice")),
                    new MarkdownBlock("```java\nint x = 1;\n```", 2, 2, List.of("Invoice")),
                    new MarkdownBlock(
                            MarkdownBlocks.IMAGE_PLACEHOLDER + ": 100x100px, JPG>",
                            3,
                            3,
                            List.of("Invoice")));

    @Test
    void buildsTypedBlocksWithoutRewritingTheMarkdown() {
        ParsedDocument document = ParsedDocumentBuilder.build("report.pdf", 3, BLOCKS);

        assertEquals(ParsedDocument.SCHEMA_VERSION, document.schemaVersion());
        assertEquals("report.pdf", document.source());
        assertEquals(3, document.sourcePages());
        assertEquals(3, document.coveredPages());
        assertEquals(6, document.blocks().size());
        assertEquals(
                List.of("heading", "paragraph", "table", "list", "code", "image"),
                document.blocks().stream().map(ParsedBlock::type).toList());
        assertEquals(1, document.blockCounts().get("heading"));
        assertEquals(1, document.blockCounts().get("table"));
        assertEquals(1, document.blockCounts().get("code"));

        ParsedBlock heading = document.blocks().get(0);
        assertEquals(1, heading.headingLevel());
        assertEquals(List.of("Invoice"), heading.headingPath());

        ParsedBlock paragraph = document.blocks().get(1);
        assertNull(paragraph.headingLevel());
        assertEquals(2, paragraph.links().size());
        assertEquals("Alice", paragraph.links().get(0).text());
        assertEquals("https://example.test/a", paragraph.links().get(0).url());

        ParsedTable table = document.blocks().get(2).table();
        assertNotNull(table);
        assertEquals(List.of("Item", "Qty"), table.headers());
        assertEquals(List.of(List.of("Widget", "2"), List.of("Gadget", "3")), table.rows());
        assertEquals(2, table.rowCount());
        assertEquals(2, table.columnCount());
        assertEquals(2, document.blocks().get(2).pageEnd());

        assertEquals(1, document.blocks().get(3).listLevel());
        assertEquals("java", document.blocks().get(4).codeLanguage());
        assertNull(document.blocks().get(5).table());
    }

    @Test
    void jsonRoundTripIsLosslessForMarkdownAndTypes() {
        ParsedDocument original = ParsedDocumentBuilder.build("report.pdf", 3, BLOCKS);

        String json = mapper.writeValueAsString(original);
        ParsedDocument readBack = mapper.readValue(json, ParsedDocument.class);

        assertEquals(original, readBack);
        assertEquals(MarkdownBlocks.join(BLOCKS), original.toMarkdown());
        assertEquals(MarkdownBlocks.join(BLOCKS), readBack.toMarkdown());
        assertEquals(
                original.blocks().stream().map(ParsedBlock::markdown).toList(),
                readBack.blocks().stream().map(ParsedBlock::markdown).toList());
        assertEquals(original.blocks().get(2).table(), readBack.blocks().get(2).table());
        assertEquals(original.blocks().get(1).links(), readBack.blocks().get(1).links());
    }

    @Test
    void tableCellsKeepEscapedPipesAndPadShortRows() {
        ParsedDocument document =
                ParsedDocumentBuilder.build(
                        "table.pdf",
                        1,
                        List.of(
                                new MarkdownBlock(
                                        "| A | B |\n| --- | --- |\n| x \\| y |\n| z | 1 | 2 |",
                                        1,
                                        1)));

        ParsedTable table = document.blocks().get(0).table();
        assertEquals(List.of("A", "B"), table.headers());
        assertEquals(List.of(List.of("x \\| y", ""), List.of("z", "1", "2")), table.rows());
    }
}
