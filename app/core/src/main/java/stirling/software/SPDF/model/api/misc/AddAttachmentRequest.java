package stirling.software.SPDF.model.api.misc;

import java.util.List;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

@Data
@EqualsAndHashCode(callSuper = true)
public class AddAttachmentRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "Files to attach to the PDF (up to 50 MB each, 200 MB in total)",
            required = true,
            format = "binary")
    private List<FileUpload> attachments;

    @RestForm
    @Schema(
            description = "Convert the resulting PDF to PDF/A-3b format after adding attachments",
            defaultValue = "false")
    private boolean convertToPdfA3b = false;

    public List<MultipartFile> getAttachments() {
        return MultipartFiles.of(attachments);
    }

    public void setAttachments(List<? extends FileUpload> attachments) {
        this.attachments = attachments == null ? null : new java.util.ArrayList<>(attachments);
    }
}
