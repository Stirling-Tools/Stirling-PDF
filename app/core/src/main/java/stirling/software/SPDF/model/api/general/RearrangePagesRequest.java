package stirling.software.SPDF.model.api.general;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.SPDF.model.SortTypes;
import stirling.software.SPDF.model.api.PDFWithPageNums;

@Data
@EqualsAndHashCode(callSuper = true)
public class RearrangePagesRequest extends PDFWithPageNums {

    @RestForm
    @Schema(
            implementation = SortTypes.class,
            description =
                    "Omit or CUSTOM to use pageNumbers. Presets: REVERSE_ORDER, DUPLEX_SORT"
                            + " (fronts then backs reversed), BOOKLET_SORT, SIDE_STITCH_BOOKLET_SORT,"
                            + " ODD_EVEN_SPLIT (odd then even), ODD_EVEN_MERGE (interleave the halves"
                            + " back together, inverse of ODD_EVEN_SPLIT), REMOVE_FIRST, REMOVE_LAST,"
                            + " REMOVE_FIRST_AND_LAST, DUPLICATE (copies = pageNumbers, default 2).")
    private String customMode;
}
