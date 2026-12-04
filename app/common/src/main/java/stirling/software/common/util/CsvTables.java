package stirling.software.common.util;

import java.util.ArrayList;
import java.util.List;

/** Splits a CSV that holds several tables, one after another, into one CSV per table. */
public final class CsvTables {

    private CsvTables() {}

    /**
     * The tables in {@code csv}, in order, each with its own line ends. Tables are separated by a
     * blank line, as Stirling Office Convert writes them; a blank line inside a quoted cell belongs
     * to that cell and does not split the table. Blank input gives an empty list.
     */
    public static List<String> split(String csv) {
        List<String> tables = new ArrayList<>();
        boolean quoted = false;
        int tableStart = 0;
        int lineStart = 0;
        for (int i = 0; i < csv.length(); i++) {
            char c = csv.charAt(i);
            if (c == '"') {
                quoted = !quoted;
            } else if (c == '\n' && !quoted) {
                if (csv.substring(lineStart, i).isBlank()) {
                    add(tables, csv.substring(tableStart, lineStart));
                    tableStart = i + 1;
                }
                lineStart = i + 1;
            }
        }
        add(tables, csv.substring(tableStart));
        return tables;
    }

    private static void add(List<String> tables, String table) {
        if (!table.isBlank()) {
            tables.add(table);
        }
    }
}
