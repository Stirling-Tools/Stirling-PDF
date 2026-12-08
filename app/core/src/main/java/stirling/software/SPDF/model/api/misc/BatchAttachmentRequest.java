package stirling.software.SPDF.model.api.misc;

import java.util.List;

import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

@Data
@EqualsAndHashCode(callSuper = true)
public class BatchAttachmentRequest extends PDFFile {
    @RestForm private String opsJson;
    @RestForm private List<FileUpload> attachments;
    @RestForm private boolean convertToPdfA3b;

    public List<MultipartFile> getAttachments() {
        return MultipartFiles.of(attachments);
    }

    public void setAttachments(List<? extends FileUpload> attachments) {
        this.attachments = attachments == null ? null : new java.util.ArrayList<>(attachments);
    }
}
