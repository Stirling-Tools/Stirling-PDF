package stirling.software.common.util;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class BidiTextUtilsTest {

    @Test
    void returnsNullAndEmptyUnchanged() {
        assertThat(BidiTextUtils.visualOrder(null)).isNull();
        assertThat(BidiTextUtils.visualOrder("")).isEmpty();
        assertThat(BidiTextUtils.visualOrderLines(null)).isNull();
        assertThat(BidiTextUtils.visualOrderLines("")).isEmpty();
    }

    @Test
    void leavesPureLtrUnchanged() {
        assertThat(BidiTextUtils.visualOrder("John Smith 123")).isEqualTo("John Smith 123");
        assertThat(BidiTextUtils.visualOrderLines("Line 1\nLine 2\r\nLine 3"))
                .isEqualTo("Line 1\nLine 2\r\nLine 3");
    }

    @Test
    void reordersArabicAndHebrewIntoVisualOrder() {
        assertThat(BidiTextUtils.visualOrder("محمد")).isEqualTo("دمحم");
        assertThat(BidiTextUtils.visualOrder("مرحبا")).isEqualTo("ابحرم");
        assertThat(BidiTextUtils.visualOrder("שלום")).isEqualTo("םולש");
    }

    @Test
    void reordersMixedLtrAndRtlRuns() {
        assertThat(BidiTextUtils.visualOrder("Name: محمد")).isEqualTo("Name: دمحم");
        assertThat(BidiTextUtils.visualOrder("Hello שלום 2026")).isEqualTo("Hello 2026 םולש");
    }

    @Test
    void mirrorsBracketsInsideRtlRuns() {
        assertThat(BidiTextUtils.visualOrder("(שלום)")).isEqualTo("(םולש)");
    }

    @Test
    void reordersEachLineIndependentlyWhilePreservingLineEndings() {
        assertThat(BidiTextUtils.visualOrderLines("محمد\nعلي")).isEqualTo("دمحم\nيلع");
        assertThat(BidiTextUtils.visualOrderLines("محمد\r\nName: علي\rשלום"))
                .isEqualTo("دمحم\r\nName: يلع\rםולש");
    }
}
