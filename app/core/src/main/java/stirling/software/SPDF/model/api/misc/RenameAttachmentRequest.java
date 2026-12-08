package stirling.software.SPDF.model.api.misc;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class RenameAttachmentRequest extends PDFFile {

    @RestForm
    @Schema(description = "The current name of the attachment to rename", required = true)
    private String attachmentName;

    @RestForm
    @Schema(description = "The new name for the attachment", required = true)
    private String newName;
}
