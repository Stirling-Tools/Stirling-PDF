package stirling.software.common.model.api.converters;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class EmlToPdfRequest extends PDFFile {

    @RestForm
    @Schema(description = "Include email attachments in the PDF output", example = "false")
    private boolean includeAttachments = false;

    @RestForm
    @Schema(
            description = "Maximum attachment size in MB to include (default 10MB, range: 1-100)",
            example = "10",
            minimum = "1",
            maximum = "100")
    private int maxAttachmentSizeMB = 10;

    @RestForm
    @Schema(description = "Download HTML intermediate file instead of PDF", example = "false")
    private boolean downloadHtml = false;

    @RestForm
    @Schema(
            description = "Include CC and BCC recipients in header (if available)",
            example = "true")
    private boolean includeAllRecipients = true;
}
