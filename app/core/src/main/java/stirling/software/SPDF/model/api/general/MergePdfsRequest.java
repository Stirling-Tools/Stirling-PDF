package stirling.software.SPDF.model.api.general;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.SPDF.model.api.MultiplePDFFiles;

@Data
@EqualsAndHashCode(callSuper = true)
public class MergePdfsRequest extends MultiplePDFFiles {

    @RestForm
    @Schema(
            description = "The type of sorting to be applied on the input files before merging.",
            enumeration = {
                "orderProvided",
                "byFileName",
                "byDateModified",
                "byDateCreated",
                "byPDFTitle"
            },
            required = true,
            defaultValue = "orderProvided")
    private String sortType = "orderProvided";

    @RestForm
    @Schema(
            description =
                    "Flag indicating whether to remove certification signatures from the merged"
                            + " PDF. If true, all certification signatures will be removed from the"
                            + " final merged document.",
            required = true,
            defaultValue = "true")
    private Boolean removeCertSign = true;

    @RestForm
    @Schema(
            description =
                    "Flag indicating whether to generate a table of contents for the merged PDF. If true, a table of contents will be created using the input filenames as chapter names.",
            defaultValue = "false")
    private boolean generateToc = false;

    @RestForm
    @Schema(
            description =
                    "JSON array of client-provided IDs for each uploaded file (same order as fileInput)")
    private String clientFileIds;
}
