package stirling.software.proprietary.connectedaccount;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;

import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.RestPath;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import jakarta.validation.constraints.NotNull;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ResponseStatusException;
import stirling.software.proprietary.policy.microsoft.ConnectedDriveWriter;
import stirling.software.proprietary.security.model.User;

@Slf4j
@stirling.software.common.web.FormOrQueryParams
@jakarta.ws.rs.Path("/api/v1/connected-accounts")
@RequiredArgsConstructor
@Tag(name = "Connected accounts", description = "Users' own OneDrive, SharePoint and Google Drive")
public class ConnectedDriveController {

    private final ConnectedAccountService service;
    private final ConnectedDriveWriter writer;
    private final ApplicationProperties applicationProperties;

    @POST
    @jakarta.ws.rs.Path("/{id}/drive/save")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> save(
            @RestPath long id,
            @NotNull @RestForm("fileInput") FileUpload fileUpload,
            @NotNull @RestForm String driveId,
            @RestForm String itemId,
            @RestForm String eTag,
            @RestForm String parentId,
            @RestForm String name) {
        MultipartFile file = MultipartFiles.of(fileUpload);
        User user =
                stirling.software.common.security.SecurityContextHolder.currentPrincipal(
                        User.class);
        if (user == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        if (!editorSavesAllowed(applicationProperties)) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN, "Saving to OneDrive from the editor is turned off");
        }
        ConnectedAccount account =
                service.findOwned(user, id)
                        .filter(owned -> owned.cloudProvider() == CloudProvider.MICROSOFT)
                        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        ConnectedDriveWriter.Target target = target(driveId, itemId, eTag, parentId, name);
        Path content = null;
        try {
            content = Files.createTempFile("stirling-drive-save-", ".bin");
            file.transferTo(content);
            return ResponseEntity.ok(writer.save(account.getId(), target, content));
        } catch (ConnectedDriveWriter.ConflictException e) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(Map.of("code", "conflict", "message", e.getMessage()));
        } catch (ConnectedDriveWriter.MissingException e) {
            return ResponseEntity.status(HttpStatus.GONE)
                    .body(Map.of("code", "missing", "message", e.getMessage()));
        } catch (AccountReconnectRequiredException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, e.getMessage());
        } catch (IOException e) {
            log.warn("Saving to the connected drive failed: {}", e.getMessage());
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, e.getMessage());
        } finally {
            if (content != null) {
                try {
                    Files.deleteIfExists(content);
                } catch (IOException e) {
                    log.debug("Could not delete {}: {}", content, e.getMessage());
                }
            }
        }
    }

    static ConnectedDriveWriter.Target target(
            String driveId, String itemId, String eTag, String parentId, String name) {
        if (isBlank(driveId)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "driveId is required");
        }
        if (!ConnectedDriveWriter.isValidId(driveId)
                || (!isBlank(itemId) && !ConnectedDriveWriter.isValidId(itemId))
                || (!isBlank(parentId) && !ConnectedDriveWriter.isValidId(parentId))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid drive or item ID");
        }
        if (!isBlank(itemId)) {
            if (isBlank(eTag)) {
                throw new ResponseStatusException(
                        HttpStatus.PRECONDITION_REQUIRED, "eTag is required to replace a file");
            }
            return new ConnectedDriveWriter.Replace(driveId, itemId, eTag);
        }
        if (isBlank(parentId) || isBlank(name)) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "itemId, or parentId and name, are required");
        }
        String trimmed = name.trim();
        if (!ConnectedDriveWriter.isValidName(trimmed)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid file name");
        }
        return new ConnectedDriveWriter.Create(driveId, parentId, trimmed, true);
    }

    static boolean editorSavesAllowed(ApplicationProperties properties) {
        return properties.getPremium().getProFeatures().getMicrosoft().isAllowEditorSaves();
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
