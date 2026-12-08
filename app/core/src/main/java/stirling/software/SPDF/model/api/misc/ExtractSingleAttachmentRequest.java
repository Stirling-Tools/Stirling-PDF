package stirling.software.SPDF.model.api.misc;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class ExtractSingleAttachmentRequest extends PDFFile {
    @RestForm
    @Schema(description = "Name of the embedded attachment to extract", required = true)
    private String attachmentName;
}
