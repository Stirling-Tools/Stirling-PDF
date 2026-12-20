package stirling.software.proprietary.model.docparse;

import java.util.List;

/** GFM table cells extracted from a Markdown block; the raw Markdown stays on the block. */
public record ParsedTable(List<String> headers, List<List<String>> rows) {

    public ParsedTable {
        headers = headers == null ? List.of() : List.copyOf(headers);
        rows = rows == null ? List.of() : rows.stream().map(row -> List.copyOf(row)).toList();
    }

    public int rowCount() {
        return rows.size();
    }

    public int columnCount() {
        return headers.size();
    }
}
