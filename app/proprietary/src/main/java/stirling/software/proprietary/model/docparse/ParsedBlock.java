package stirling.software.proprietary.model.docparse;

import java.util.List;

import com.fasterxml.jackson.annotation.JsonInclude;

/**
 * A parsed block with its typed view plus the original Markdown. Keeping {@code markdown} verbatim
 * makes the JSON lossless: exports and chunks can be rebuilt from it without re-parsing the PDF.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ParsedBlock(
        int index,
        String type,
        String markdown,
        int pageStart,
        int pageEnd,
        List<String> headingPath,
        Integer headingLevel,
        Integer listLevel,
        String codeLanguage,
        List<ParsedLink> links,
        ParsedTable table) {

    public static final String TYPE_HEADING = "heading";
    public static final String TYPE_PARAGRAPH = "paragraph";
    public static final String TYPE_LIST = "list";
    public static final String TYPE_TABLE = "table";
    public static final String TYPE_CODE = "code";
    public static final String TYPE_IMAGE = "image";

    public ParsedBlock {
        headingPath = headingPath == null ? List.of() : List.copyOf(headingPath);
        links = links == null ? List.of() : List.copyOf(links);
    }
}
