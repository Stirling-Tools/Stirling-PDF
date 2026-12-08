package stirling.software.proprietary.model.api.converters;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class PdfToPdfUaRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "PDF/UA conformance level to target",
            defaultValue = "ua1",
            enumeration = {"ua1", "ua2"})
    private String profile = "ua1";

    @RestForm
    @Schema(
            description =
                    "Document title, required by PDF/UA. Falls back to the first heading, then the"
                            + " filename.")
    private String title;

    @RestForm
    @Schema(
            description =
                    "Document language as a BCP-47 tag, for example en-US. Applied only when the"
                            + " document does not already declare one, unless overrideLanguage is"
                            + " set.",
            defaultValue = "en-US")
    private String language = "en-US";

    @RestForm
    @Schema(
            description =
                    "Replace the language the document already declares. Off by default, so a"
                            + " document is never relabelled into a language it is not written in.",
            defaultValue = "false")
    private Boolean overrideLanguage = false;

    @RestForm
    @Schema(
            description =
                    "What to do with an existing structure tree: keep it, rebuild it, or decide"
                            + " automatically",
            defaultValue = "auto",
            enumeration = {"auto", "keep", "rebuild"})
    private String existingTags = "auto";

    @Schema(
            description =
                    "How to treat images with no description. require-alt leaves them undescribed so"
                            + " the report asks for input; mark-decorative treats every image as"
                            + " decoration.",
            defaultValue = "require-alt",
            enumeration = {"require-alt", "mark-decorative"})
    @RestForm
    private String figurePolicy = "require-alt";

    @RestForm
    @Schema(
            description =
                    "Embed fonts the document references but does not carry. Required for"
                            + " conformance and needs Ghostscript.",
            defaultValue = "true")
    private Boolean embedFonts = true;

    @RestForm
    @Schema(
            description =
                    "Alt text for figures, one key=description per line, e.g. \"0:12=Bar"
                            + " chart of revenue\". Keys come from accessibility-report's"
                            + " figuresNeedingDescription.")
    private String altText;
}
