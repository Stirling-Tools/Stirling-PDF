package stirling.software.proprietary.model.api.ua;

import java.util.List;

import org.eclipse.microprofile.openapi.annotations.media.Schema;

import lombok.Data;

/** One accessibility problem, grouped across all of its occurrences. */
@Data
@Schema(description = "A single accessibility issue found in a document")
public class AccessibilityIssue {

    @Schema(description = "ISO 14289 clause, e.g. 7.3")
    private String clause;

    @Schema(description = "Test number within the clause")
    private String testNumber;

    @Schema(description = "Plain-English description of the problem")
    private String message;

    @Schema(description = "The validator's own wording, for support and debugging")
    private String technicalMessage;

    @Schema(description = "error or warning")
    private String severity = "error";

    @Schema(description = "Standard the check came from, e.g. PDF/UA-1")
    private String specification;

    @Schema(description = "Where the problem was found, when the validator reports it")
    private String location;

    @Schema(description = "How many times this issue occurs")
    private int occurrences;

    @Schema(description = "True when the converter can fix this without human input")
    private boolean autoFixable;

    @Schema(description = "The validator's message for the first occurrence, with its arguments")
    private String errorMessage;

    @Schema(description = "The validator's rule categories, e.g. structure, font, alt-text")
    private List<String> tags = List.of();

    @Schema(description = "The validator's object type the rule applies to, e.g. SEFigure")
    private String object;

    @Schema(description = "The validator's test expression, for support and debugging")
    private String test;

    @Schema(description = "Clauses of other standards the rule cites, e.g. ISO 32000-1:2008 14.7")
    private List<String> references = List.of();

    @Schema(
            description =
                    "One-based pages the issue occurs on, from the first 100 occurrences the"
                            + " validator keeps; empty when it recorded no page, as for"
                            + " document-level rules and tag-tree elements. See pagesComplete.")
    private List<Integer> pages = List.of();

    @Schema(
            description =
                    "False when the issue occurs more often than the validator kept, so pages"
                            + " lists only some of the pages it occurs on")
    private boolean pagesComplete = true;
}
