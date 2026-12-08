package stirling.software.SPDF.model.api.misc;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class DeleteAttachmentRequest extends PDFFile {

    @RestForm
    @Schema(description = "The name of the attachment to delete", required = true)
    private String attachmentName;
}
