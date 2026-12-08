package stirling.software.proprietary.storage.controller;

import java.io.IOException;
import java.net.URI;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;

import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.RestPath;
import org.jboss.resteasy.reactive.RestQuery;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import jakarta.validation.constraints.NotNull;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.PUT;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.security.Authentication;
import stirling.software.common.web.ContentDisposition;
import stirling.software.common.web.HttpHeaders;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ResponseStatusException;
import stirling.software.proprietary.audit.AuditEventType;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.service.AuditService;
import stirling.software.proprietary.storage.model.FileShare;
import stirling.software.proprietary.storage.model.StoredFile;
import stirling.software.proprietary.storage.model.api.CreateShareLinkRequest;
import stirling.software.proprietary.storage.model.api.ShareLinkAccessResponse;
import stirling.software.proprietary.storage.model.api.ShareLinkMetadataResponse;
import stirling.software.proprietary.storage.model.api.ShareLinkResponse;
import stirling.software.proprietary.storage.model.api.ShareWithUserRequest;
import stirling.software.proprietary.storage.model.api.StoredFileResponse;
import stirling.software.proprietary.storage.provider.StorageProvider;
import stirling.software.proprietary.storage.service.FileStorageService;

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/storage")
@RequiredArgsConstructor
@Slf4j
@Tag(
        name = "File Storage",
        description = "Stored file management, sharing, and share link operations")
public class FileStorageController {

    private static final Duration SIGNED_URL_TTL = Duration.ofMinutes(5);

    private final FileStorageService fileStorageService;
    private final StorageProvider storageProvider;
    private final AuditService auditService;

    @POST
    @Path("/files")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @Produces(MediaType.APPLICATION_JSON_VALUE)
    public StoredFileResponse uploadFile(
            @NotNull @RestForm("file") FileUpload fileUpload,
            @RestForm("historyBundle") FileUpload historyBundleUpload,
            @RestForm("auditLog") FileUpload auditLogUpload) {
        MultipartFile file = MultipartFiles.of(fileUpload);
        MultipartFile historyBundle = MultipartFiles.of(historyBundleUpload);
        MultipartFile auditLog = MultipartFiles.of(auditLogUpload);
        User user = fileStorageService.requireAuthenticatedUser();
        return fileStorageService.storeFileResponse(user, file, historyBundle, auditLog);
    }

    @PUT
    @Path("/files/{fileId}")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @Produces(MediaType.APPLICATION_JSON_VALUE)
    public StoredFileResponse updateFile(
            @RestPath Long fileId,
            @NotNull @RestForm("file") FileUpload fileUpload,
            @RestForm("historyBundle") FileUpload historyBundleUpload,
            @RestForm("auditLog") FileUpload auditLogUpload) {
        MultipartFile file = MultipartFiles.of(fileUpload);
        MultipartFile historyBundle = MultipartFiles.of(historyBundleUpload);
        MultipartFile auditLog = MultipartFiles.of(auditLogUpload);
        User user = fileStorageService.requireAuthenticatedUser();
        return fileStorageService.updateFileResponse(user, fileId, file, historyBundle, auditLog);
    }

    @GET
    @Path("/files")
    @Produces(MediaType.APPLICATION_JSON_VALUE)
    public List<StoredFileResponse> listFiles() {
        User user = fileStorageService.requireAuthenticatedUser();
        return fileStorageService.listAccessibleFileResponses(user);
    }

    @GET
    @Path("/files/{fileId}")
    @Produces(MediaType.APPLICATION_JSON_VALUE)
    public StoredFileResponse getFileMetadata(@RestPath Long fileId) {
        User user = fileStorageService.requireAuthenticatedUser();
        return fileStorageService.getAccessibleFileResponse(user, fileId);
    }

    @GET
    @Path("/files/{fileId}/download")
    public ResponseEntity<stirling.software.common.io.Resource> downloadFile(
            @RestPath Long fileId, @RestQuery @DefaultValue("false") boolean inline) {
        User user = fileStorageService.requireAuthenticatedUser();
        StoredFile file = fileStorageService.getAccessibleFile(user, fileId);
        fileStorageService.requireReadAccess(user, file);
        Optional<ResponseEntity<stirling.software.common.io.Resource>> redirect =
                tryRedirectToSignedUrl(file, inline);
        return redirect.orElseGet(() -> buildFileResponse(file, inline));
    }

    @DELETE
    @Path("/files/{fileId}")
    public ResponseEntity<Void> deleteFile(@RestPath Long fileId) {
        User user = fileStorageService.requireAuthenticatedUser();
        StoredFile file = fileStorageService.getOwnedFile(user, fileId);
        fileStorageService.deleteFile(user, file);
        return ResponseEntity.noContent().build();
    }

    @POST
    @Path("/files/{fileId}/shares/users")
    @Produces(MediaType.APPLICATION_JSON_VALUE)
    public StoredFileResponse shareWithUser(@RestPath Long fileId, ShareWithUserRequest request) {
        User owner = fileStorageService.requireAuthenticatedUser();
        if (request == null || request.getUsername() == null || request.getUsername().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Username is required");
        }
        return fileStorageService.shareWithUserResponse(
                owner,
                fileId,
                request.getUsername(),
                fileStorageService.normalizeShareRole(request.getAccessRole()));
    }

    @DELETE
    @Path("/files/{fileId}/shares/users/{username}")
    public ResponseEntity<Void> revokeUserShare(@RestPath Long fileId, @RestPath String username) {
        User owner = fileStorageService.requireAuthenticatedUser();
        StoredFile file = fileStorageService.getOwnedFile(owner, fileId);
        fileStorageService.revokeUserShare(owner, file, username);
        return ResponseEntity.noContent().build();
    }

    @DELETE
    @Path("/files/{fileId}/shares/self")
    public ResponseEntity<Void> leaveUserShare(@RestPath Long fileId) {
        User user = fileStorageService.requireAuthenticatedUser();
        StoredFile file = fileStorageService.getAccessibleFile(user, fileId);
        fileStorageService.leaveUserShare(user, file);
        return ResponseEntity.noContent().build();
    }

    @POST
    @Path("/files/{fileId}/shares/links")
    @Produces(MediaType.APPLICATION_JSON_VALUE)
    public ShareLinkResponse createShareLink(
            @RestPath Long fileId, CreateShareLinkRequest request) {
        User owner = fileStorageService.requireAuthenticatedUser();
        StoredFile file = fileStorageService.getOwnedFile(owner, fileId);
        FileShare share =
                fileStorageService.createShareLink(
                        owner,
                        file,
                        fileStorageService.normalizeShareRole(
                                request != null ? request.getAccessRole() : null));
        return ShareLinkResponse.builder()
                .token(share.getShareToken())
                .accessRole(
                        share.getAccessRole() != null
                                ? share.getAccessRole().name().toLowerCase(Locale.ROOT)
                                : null)
                .createdAt(share.getCreatedAt())
                .expiresAt(share.getExpiresAt())
                .build();
    }

    @DELETE
    @Path("/files/{fileId}/shares/links/{token}")
    public ResponseEntity<Void> revokeShareLink(@RestPath Long fileId, @RestPath String token) {
        User owner = fileStorageService.requireAuthenticatedUser();
        StoredFile file = fileStorageService.getOwnedFile(owner, fileId);
        fileStorageService.revokeShareLink(owner, file, token);
        return ResponseEntity.noContent().build();
    }

    @GET
    @Path("/share-links/{token}")
    public ResponseEntity<stirling.software.common.io.Resource> downloadShareLink(
            @RestPath String token, @RestQuery @DefaultValue("false") boolean inline) {
        Authentication authentication =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        fileStorageService.ensureShareLinksEnabled();
        FileShare share = fileStorageService.getShareByToken(token);
        if (!fileStorageService.canAccessShareLink(share, authentication)) {
            HttpStatus status =
                    isAuthenticated(authentication)
                            ? HttpStatus.FORBIDDEN
                            : HttpStatus.UNAUTHORIZED;
            String message =
                    status == HttpStatus.FORBIDDEN
                            ? "Access denied for this share link"
                            : "Authentication required for this share link";
            throw new ResponseStatusException(status, message);
        }
        fileStorageService.requireReadAccess(share);
        fileStorageService.recordShareAccess(share, authentication, inline);
        StoredFile file = share.getFile();
        Optional<ResponseEntity<stirling.software.common.io.Resource>> redirect =
                tryRedirectToSignedUrl(file, inline);
        return redirect.orElseGet(() -> buildFileResponse(file, inline));
    }

    @GET
    @Path("/share-links/{token}/metadata")
    public ShareLinkMetadataResponse getShareLinkMetadata(@RestPath String token) {
        Authentication authentication =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        fileStorageService.ensureShareLinksEnabled();
        FileShare share = fileStorageService.getShareByToken(token);
        if (!fileStorageService.canAccessShareLink(share, authentication)) {
            HttpStatus status =
                    isAuthenticated(authentication)
                            ? HttpStatus.FORBIDDEN
                            : HttpStatus.UNAUTHORIZED;
            String message =
                    status == HttpStatus.FORBIDDEN
                            ? "Access denied for this share link"
                            : "Authentication required for this share link";
            throw new ResponseStatusException(status, message);
        }
        StoredFile file = share.getFile();
        ShareLinkMetadataResponse.ShareLinkMetadataResponseBuilder response =
                ShareLinkMetadataResponse.builder()
                        .shareToken(share.getShareToken())
                        .fileName(file.getOriginalFilename())
                        .accessRole(
                                share.getAccessRole() != null
                                        ? share.getAccessRole().name().toLowerCase(Locale.ROOT)
                                        : null)
                        .createdAt(share.getCreatedAt())
                        .expiresAt(share.getExpiresAt());
        if (!isAuthenticated(authentication)) {
            return response.build();
        }
        User owner = file.getOwner();
        boolean ownedByCurrentUser = fileStorageService.isOwnedByCaller(file, authentication);
        return response.fileId(file.getId())
                .owner(owner != null ? owner.getUsername() : null)
                .ownedByCurrentUser(ownedByCurrentUser)
                .build();
    }

    @GET
    @Path("/share-links/accessed")
    public List<ShareLinkMetadataResponse> listAccessedShareLinks() {
        fileStorageService.ensureShareLinksEnabled();
        User user = fileStorageService.requireAuthenticatedUser();
        return fileStorageService.listAccessedShareLinkResponses(user);
    }

    @GET
    @Path("/files/{fileId}/shares/links/{token}/accesses")
    public List<ShareLinkAccessResponse> listShareAccesses(
            @RestPath Long fileId, @RestPath String token) {
        fileStorageService.ensureShareLinksEnabled();
        User owner = fileStorageService.requireAuthenticatedUser();
        StoredFile file = fileStorageService.getOwnedFile(owner, fileId);
        return fileStorageService.listShareAccessResponses(owner, file, token);
    }

    private ResponseEntity<stirling.software.common.io.Resource> buildFileResponse(
            StoredFile file, boolean inline) {
        stirling.software.common.io.Resource resource = fileStorageService.loadFile(file);
        if (file.getEncryptionKeyId() != null) {
            // Compliance marker: a plaintext copy of encrypted-at-rest content left the platform
            // (inline=true is an in-app view; false is a saved download).
            auditService.audit(
                    AuditEventType.STORAGE_ENCRYPTION,
                    Map.of(
                            "action",
                            "plaintextExport",
                            "fileId",
                            file.getId(),
                            "inline",
                            inline,
                            "keyId",
                            file.getEncryptionKeyId()));
        }
        String contentType =
                file.getContentType() == null
                        ? MediaType.APPLICATION_OCTET_STREAM_VALUE
                        : file.getContentType();
        ContentDisposition disposition =
                ContentDisposition.builder(inline ? "inline" : "attachment")
                        .filename(file.getOriginalFilename())
                        .build();
        HttpHeaders headers = new HttpHeaders();
        headers.setContentDisposition(disposition);
        try {
            headers.setContentType(MediaType.parseMediaType(contentType));
        } catch (IllegalArgumentException ex) {
            headers.setContentType(MediaType.APPLICATION_OCTET_STREAM);
        }
        headers.setContentLength(file.getSizeBytes());
        return ResponseEntity.ok().headers(headers).body(resource);
    }

    private boolean isAuthenticated(Authentication authentication) {
        return authentication != null
                && authentication.isAuthenticated()
                && !"anonymousUser".equals(authentication.getPrincipal());
    }

    private Optional<ResponseEntity<stirling.software.common.io.Resource>> tryRedirectToSignedUrl(
            StoredFile file, boolean inline) {
        if (file == null || file.getStorageKey() == null || file.getStorageKey().isBlank()) {
            return Optional.empty();
        }
        try {
            Optional<URI> signed =
                    storageProvider.signedDownloadUrl(
                            file.getStorageKey(),
                            SIGNED_URL_TTL,
                            inline,
                            file.getOriginalFilename());
            if (signed.isEmpty()) {
                return Optional.empty();
            }
            HttpHeaders headers = new HttpHeaders();
            headers.setLocation(signed.get());
            ResponseEntity<stirling.software.common.io.Resource> response =
                    ResponseEntity.status(HttpStatus.FOUND).headers(headers).build();
            return Optional.of(response);
        } catch (IOException e) {
            log.warn(
                    "Failed to create signed download URL for file {} (key: {}), falling back to streaming",
                    file.getId(),
                    file.getStorageKey(),
                    e);
            return Optional.empty();
        }
    }
}
