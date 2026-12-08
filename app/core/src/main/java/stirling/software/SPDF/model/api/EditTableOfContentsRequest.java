package stirling.software.SPDF.model.api;

import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = false)
public class EditTableOfContentsRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "The full new outline as a JSON array of {title, pageNumber, children[]}",
            type = SchemaType.STRING,
            example =
                    "[{\\\"title\\\":\\\"Chapter 1\\\",\\\"pageNumber\\\":1,\\\"children\\\":[{\\\"title\\\":\\\"Section 1.1\\\",\\\"pageNumber\\\":2}]}]")
    private String bookmarkData;

    @RestForm
    @Schema(
            description =
                    "Ignored: existing bookmarks are always replaced. To add to them, read"
                            + " them with extract-bookmarks and send the full list.",
            example = "true")
    private Boolean replaceExisting;
}
