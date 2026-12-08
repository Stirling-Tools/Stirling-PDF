package stirling.software.SPDF.model.api.misc;

import java.util.List;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import lombok.Data;

import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

@Data
public class CreatePortfolioRequest {

    @RestForm
    @Schema(
            description = "The files to bundle into the PDF Portfolio.",
            required = true,
            format = "binary")
    private List<FileUpload> files;

    @RestForm
    @Schema(
            description = "Title shown on the portfolio cover page.",
            defaultValue = "PDF Portfolio")
    private String coverTitle = "PDF Portfolio";

    public List<MultipartFile> getFiles() {
        return MultipartFiles.of(files);
    }

    public void setFiles(List<? extends FileUpload> files) {
        this.files = files == null ? null : new java.util.ArrayList<>(files);
    }
}
