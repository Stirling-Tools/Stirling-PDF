package stirling.software.proprietary.policy.controller;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.server.multipart.FormValue;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

import lombok.Data;

import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartRequests;

/**
 * A supporting file paired with the asset key a pipeline step references from its {@code
 * fileParameters}. The same key may appear on more than one asset to supply multiple files.
 */
@Data
@Schema(description = "A supporting file bound to the asset key a pipeline step references")
public class NamedAsset {

    @NotBlank
    @Schema(
            description = "Asset key referenced by a step's fileParameters",
            example = "company-logo")
    private String key;

    @NotNull
    @Schema(description = "The supporting file", format = "binary")
    private MultipartFile file;

    /** Binds and validates {@code prefix[i].key} / {@code prefix[i].file} parts, as Spring did. */
    static List<NamedAsset> fromRequest(String prefix) {
        List<NamedAsset> out = new ArrayList<>();
        for (Map<String, FormValue> part : MultipartRequests.indexedParts(prefix)) {
            NamedAsset asset = new NamedAsset();
            asset.setKey(MultipartRequests.text(part.get("key")));
            asset.setFile(MultipartRequests.file(prefix + ".file", part.get("file")));
            out.add(asset);
        }
        return MultipartRequests.validated(prefix, out);
    }
}
