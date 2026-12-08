package stirling.software.SPDF.model.api.misc;

import java.util.Map;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class MetadataRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "True removes all metadata, including XMP, and ignores the other fields",
            defaultValue = "false",
            required = true)
    private Boolean deleteAll = false;

    @RestForm
    @Schema(
            description =
                    "True keeps the current value of every standard field left out, instead of"
                            + " removing it",
            defaultValue = "false")
    private Boolean keepOmitted = false;

    @RestForm
    @Schema(
            description = "The author of the document. Omit to remove it unless keepOmitted=true.",
            example = "author")
    private String author;

    @RestForm
    @Schema(
            description =
                    "The creation date of the document (format: yyyy/MM/dd HH:mm:ss). Omit to"
                            + " remove it unless keepOmitted=true.",
            pattern = "yyyy/MM/dd HH:mm:ss",
            example = "2023/10/01 12:00:00")
    private String creationDate;

    @RestForm
    @Schema(
            description = "The creator of the document. Omit to remove it unless keepOmitted=true.",
            example = "creator")
    private String creator;

    @RestForm
    @Schema(
            description =
                    "The keywords for the document. Omit to remove it unless keepOmitted=true.",
            example = "keywords")
    private String keywords;

    @RestForm
    @Schema(
            description =
                    "The modification date of the document (format: yyyy/MM/dd HH:mm:ss). Omit to"
                            + " remove it unless keepOmitted=true.",
            pattern = "yyyy/MM/dd HH:mm:ss",
            example = "2023/10/01 12:00:00")
    private String modificationDate;

    @RestForm
    @Schema(
            description =
                    "The producer of the document. Omit to remove it unless keepOmitted=true.",
            example = "producer")
    private String producer;

    @RestForm
    @Schema(
            description = "The subject of the document. Omit to remove it unless keepOmitted=true.",
            example = "subject")
    private String subject;

    @RestForm
    @Schema(
            description = "The title of the document. Omit to remove it unless keepOmitted=true.",
            example = "title")
    private String title;

    @Schema(
            description =
                    "The trapped status of the document. Omit to remove it unless keepOmitted=true;"
                            + " readers treat a missing value as Unknown.",
            enumeration = {"True", "False", "Unknown"})
    @RestForm
    private String trapped;

    @Schema(
            description =
                    "Custom metadata to add or update, e.g. {\"Department\":\"Finance\"}."
                            + " Existing custom keys are kept. customKeyN/customValueN pairs also"
                            + " work.")
    private Map<String, String> allRequestParams;
}
