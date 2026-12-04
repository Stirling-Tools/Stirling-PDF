package stirling.software.common.util;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class CsvTablesTest {

    @Test
    void splitsAtBlankLinesBetweenTables() {
        assertThat(CsvTables.split("a,b\r\n1,2\r\n\r\nc,d\r\n3,4\r\n"))
                .containsExactly("a,b\r\n1,2\r\n", "c,d\r\n3,4\r\n");
    }

    @Test
    void keepsABlankLineInsideAQuotedCell() {
        assertThat(CsvTables.split("a,b\r\n1,\"x\r\n\r\ny\"\r\n\r\nc,d\r\n2,3\r\n"))
                .containsExactly("a,b\r\n1,\"x\r\n\r\ny\"\r\n", "c,d\r\n2,3\r\n");
    }

    @Test
    void oneTableStaysWhole() {
        assertThat(CsvTables.split("a,b\n1,2\n")).containsExactly("a,b\n1,2\n");
    }

    @Test
    void blankInputHasNoTables() {
        assertThat(CsvTables.split("")).isEmpty();
        assertThat(CsvTables.split("\r\n\r\n")).isEmpty();
    }
}
