package stirling.software.proprietary.policy.asset;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.RestPath;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import io.github.pixee.security.Filenames;

import jakarta.validation.constraints.NotNull;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.common.annotations.api.HiddenApi;
import stirling.software.common.io.ByteArrayResource;
import stirling.software.common.io.Resource;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.web.ContentDisposition;
import stirling.software.common.web.HttpHeaders;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ResponseStatusException;
import stirling.software.proprietary.policy.config.PolicyAccessGuard;
import stirling.software.proprietary.policy.config.PolicyManagementAuthority;
import stirling.software.proprietary.policy.store.PolicyStore;

/**
 * Stored supporting files for pipelines: the certificate/image/overlay a step needs beyond its
 * document stream. Uploaded when a pipeline is built, persisted server-side, and referenced from a
 * step's {@code fileParameters} as {@code asset:<id>} - so triggered and scheduled runs have the
 * file without anyone re-supplying it. Team-scoped exactly like the policies that reference them.
 */
@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/policies/assets")
@HiddenApi
@RequiredArgsConstructor
@Tag(name = "Policies", description = "Run tool pipelines on the backend")
public class PolicyAssetController {

    /** Defensive cap; supporting files (certs, images, overlay PDFs) are far smaller. */
    private static final long MAX_ASSET_BYTES = 50L * 1024 * 1024;

    private final PolicyAssetStore assetStore;
    private final PolicyStore policyStore;
    private final PolicyAccessGuard policyAccessGuard;
    private final PolicyManagementAuthority policyManagementAuthority;
    private final ApplicationProperties applicationProperties;

    @POST
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(
            summary = "Upload a pipeline supporting file",
            description =
                    "Stores a supporting file (multipart field 'file') for pipeline steps to"
                            + " reference from their fileParameters as 'asset:<id>', and returns"
                            + " its metadata including the assigned id.")
    public ResponseEntity<PolicyAsset> upload(@NotNull @RestForm("file") FileUpload fileUpload)
            throws IOException {
        MultipartFile file = MultipartFiles.of(fileUpload);
        requirePolicyEditingAllowed();
        if (file == null || file.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Uploaded file is empty");
        }
        if (file.getSize() > MAX_ASSET_BYTES) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Supporting files may be at most " + (MAX_ASSET_BYTES / (1024 * 1024)) + " MB");
        }
        String fileName = Filenames.toSimpleFileName(file.getOriginalFilename());
        if (fileName == null || fileName.isBlank()) {
            fileName = "asset";
        }
        PolicyAsset meta =
                new PolicyAsset(
                        null,
                        fileName,
                        file.getContentType(),
                        file.getSize(),
                        policyAccessGuard.ownerForNewPolicy(),
                        policyAccessGuard.teamForNewPolicy(),
                        System.currentTimeMillis());
        return ResponseEntity.ok(assetStore.save(meta, file.getBytes()));
    }

    @GET
    @Operation(
            summary = "List stored supporting files",
            description =
                    "Lists the supporting files visible to the caller's team (metadata only), so"
                            + " the builder can show which file a step's binding points at.")
    public List<PolicyAsset> list() {
        return policyAccessGuard.visibleFrom(assetStore);
    }

    @GET
    @Path("/{assetId}/content")
    @Operation(
            summary = "Download a stored supporting file",
            description =
                    "Returns the asset's bytes with its stored content type and filename. Gated"
                            + " like upload and delete: supporting files include signing"
                            + " certificates, so reading the bytes back needs the same authority"
                            + " that put them there, not merely team membership.")
    public ResponseEntity<Resource> content(@RestPath String assetId) {
        requirePolicyEditingAllowed();
        PolicyAsset asset = accessibleAsset(assetId);
        byte[] bytes =
                assetStore
                        .content(assetId)
                        .orElseThrow(
                                () ->
                                        new ResponseStatusException(
                                                HttpStatus.NOT_FOUND, "No asset: " + assetId));
        MediaType mediaType = MediaType.APPLICATION_OCTET_STREAM;
        try {
            if (asset.contentType() != null) {
                mediaType = MediaType.parseMediaType(asset.contentType());
            }
        } catch (RuntimeException ignored) {
            // Stored content type unparsable: serve as a generic binary.
        }
        return ResponseEntity.ok()
                .contentType(mediaType)
                .header(
                        HttpHeaders.CONTENT_DISPOSITION,
                        // UTF-8 so a non-ASCII filename encodes per RFC 5987 instead of mangling.
                        ContentDisposition.attachment()
                                .filename(asset.fileName(), StandardCharsets.UTF_8)
                                .build()
                                .toString())
                .body(new ByteArrayResource(bytes));
    }

    @DELETE
    @Path("/{assetId}")
    @Operation(
            summary = "Delete a stored supporting file",
            description =
                    "Removes an asset no pipeline references. An asset still referenced by a"
                            + " pipeline's step returns 409 - remove or replace the binding first."
                            + " (Assets are also cleaned up automatically when the pipelines"
                            + " referencing them are saved without them or deleted.)")
    public ResponseEntity<Void> delete(@RestPath String assetId) {
        requirePolicyEditingAllowed();
        accessibleAsset(assetId);
        boolean referenced =
                policyAccessGuard.visibleFrom(policyStore).stream()
                        .anyMatch(
                                policy ->
                                        PolicyAssetRefs.referencedAssetIds(policy.steps())
                                                .contains(assetId));
        if (referenced) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT, "Asset is still referenced by a pipeline step");
        }
        assetStore.delete(assetId);
        return ResponseEntity.noContent().build();
    }

    /** The asset, scoped to the caller's team — another team's asset reads as not-found. */
    private PolicyAsset accessibleAsset(String assetId) {
        return assetStore
                .get(assetId)
                .filter(policyAccessGuard::canAccess)
                .orElseThrow(
                        () ->
                                new ResponseStatusException(
                                        HttpStatus.NOT_FOUND, "No asset: " + assetId));
    }

    /** Same gate as policy edits (see {@code PolicyController#requirePolicyEditingAllowed}). */
    private void requirePolicyEditingAllowed() {
        if (!applicationProperties.getSecurity().isEnableLogin()) {
            return;
        }
        if (!policyManagementAuthority.canEditPolicies()) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN,
                    "Policies may only be created or modified by a team leader");
        }
    }
}
