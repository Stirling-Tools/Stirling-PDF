package stirling.software.proprietary.policy.controller;

import java.util.ArrayList;
import java.util.List;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import lombok.Data;

import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

/**
 * The files supplied to a policy run: the primary documents and any keyed supporting assets. Bound
 * from the multipart request via {@code @ModelAttribute}; the pipeline definition itself travels as
 * a separate typed {@code json} part.
 *
 * <p>Wire form: {@code fileInput} (repeated) for primaries, {@code assets[i].key} / {@code
 * assets[i].file} for each supporting asset, and the optional {@code fileId}.
 */
@Data
@Schema(description = "Files for a policy run: primary documents plus keyed supporting assets")
public class PolicyRunFiles {

    @RestForm
    @Schema(description = "Primary input documents", format = "binary")
    private List<FileUpload> fileInput = new ArrayList<>();

    // Bound from assets[i].key / assets[i].file parts on first read (Quarkus REST has no indexed
    // binding)
    @Schema(description = "Supporting files, each bound to the asset key its step references")
    private List<NamedAsset> assets;

    /**
     * Recorded against any failure of this run, so the client can resolve the row back to its
     * document. Opaque by contract, never a name, and only honoured for a single-document run.
     */
    @RestForm
    @Schema(
            description =
                    "The caller's opaque id for the document being run, echoed onto any failure"
                            + " recorded for this run so the originating client can resolve it."
                            + " Ignored unless exactly one primary document is supplied. Never a"
                            + " filename.")
    private String fileId;

    public List<NamedAsset> getAssets() {
        if (assets == null) {
            assets = NamedAsset.fromRequest("assets");
        }
        return assets;
    }

    public List<MultipartFile> getFileInput() {
        return MultipartFiles.of(fileInput);
    }

    public void setFileInput(List<? extends FileUpload> fileInput) {
        this.fileInput = fileInput == null ? null : new java.util.ArrayList<>(fileInput);
    }
}
