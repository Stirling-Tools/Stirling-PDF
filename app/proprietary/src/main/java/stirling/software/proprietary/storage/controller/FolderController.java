package stirling.software.proprietary.storage.controller;

import java.net.URI;
import java.util.List;
import java.util.UUID;

import org.jboss.resteasy.reactive.RestPath;

import jakarta.validation.Valid;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.PATCH;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.storage.model.api.CreateFolderRequest;
import stirling.software.proprietary.storage.model.api.FolderResponse;
import stirling.software.proprietary.storage.model.api.UpdateFolderRequest;
import stirling.software.proprietary.storage.service.FolderService;

/**
 * REST endpoints for user-owned folders. Phase A - no folder-level sharing yet (Phase 3).
 *
 * <p>All operations are scoped to the authenticated user; existing single-file storage endpoints in
 * {@link FileStorageController} are left alone so the cert-signing and standard upload flows are
 * unaffected.
 */
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/storage/folders")
@RequiredArgsConstructor
public class FolderController {

    private final FolderService folderService;

    @GET
    public List<FolderResponse> listFolders() {
        return folderService.listFolders();
    }

    @POST
    public ResponseEntity<FolderResponse> createFolder(@Valid CreateFolderRequest request) {
        FolderResponse response = folderService.createFolder(request);
        // 201 Created with Location header - conventional REST. The idempotent re-return path
        // (same id resubmitted) also lands here; treating it as 201 keeps wire semantics simple.
        return ResponseEntity.status(HttpStatus.CREATED)
                .location(URI.create("/api/v1/storage/folders/" + response.id()))
                .body(response);
    }

    @PATCH
    @Path("/{folderId}")
    public ResponseEntity<FolderResponse> updateFolder(
            @RestPath UUID folderId, @Valid UpdateFolderRequest request) {
        return ResponseEntity.ok(folderService.updateFolder(folderId, request));
    }

    @DELETE
    @Path("/{folderId}")
    public ResponseEntity<DeleteFolderResponse> deleteFolder(@RestPath UUID folderId) {
        List<UUID> removed = folderService.deleteFolder(folderId);
        return ResponseEntity.ok(new DeleteFolderResponse(removed));
    }

    public record DeleteFolderResponse(List<UUID> removedFolderIds) {}
}
