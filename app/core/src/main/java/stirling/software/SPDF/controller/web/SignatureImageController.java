package stirling.software.SPDF.controller.web;

import java.io.IOException;

import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestPath;

import jakarta.enterprise.inject.Instance;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;

import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.service.SharedSignatureService;
import stirling.software.common.service.PersonalSignatureServiceInterface;
import stirling.software.common.service.UserServiceInterface;
import stirling.software.common.util.Beans;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.ResponseEntity;

@Slf4j
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/general")
@Tag(name = "Signature Assets", description = "Retrieve saved signature images")
public class SignatureImageController {

    private final SharedSignatureService sharedSignatureService;
    private final PersonalSignatureServiceInterface personalSignatureService;
    private final UserServiceInterface userService;

    public SignatureImageController(
            SharedSignatureService sharedSignatureService,
            Instance<PersonalSignatureServiceInterface> personalSignatureService,
            Instance<UserServiceInterface> userService) {
        this.sharedSignatureService = sharedSignatureService;
        this.personalSignatureService = Beans.getIfAvailable(personalSignatureService);
        this.userService = Beans.getIfAvailable(userService);
    }

    /**
     * Get a signature image (works for both authenticated and unauthenticated users). -
     * Authenticated with proprietary: tries personal first, then shared - Unauthenticated or
     * community: tries shared only
     */
    @GET
    @Path("/signatures/{fileName}")
    public ResponseEntity<byte[]> getSignature(@RestPath String fileName) {
        try {
            byte[] imageBytes = null;

            // If proprietary service available and user authenticated, try personal folder first
            if (personalSignatureService != null && userService != null) {
                try {
                    String username = userService.getCurrentUsername();
                    imageBytes =
                            personalSignatureService.getPersonalSignatureBytes(username, fileName);
                } catch (Exception e) {
                    // Not found in personal folder or not authenticated, will try shared
                    log.debug("Personal signature not found, trying shared: {}", e.getMessage());
                }
            }

            // If not found in personal (or no personal service), try shared
            if (imageBytes == null) {
                imageBytes = sharedSignatureService.getSharedSignatureBytes(fileName);
            }

            // Determine content type from file extension
            MediaType contentType = MediaType.IMAGE_PNG; // Default
            String lowerFileName = fileName.toLowerCase();
            if (lowerFileName.endsWith(".jpg") || lowerFileName.endsWith(".jpeg")) {
                contentType = MediaType.IMAGE_JPEG;
            }

            return ResponseEntity.ok().contentType(contentType).body(imageBytes);
        } catch (IOException e) {
            log.debug("Signature not found: {}", fileName);
            return ResponseEntity.status(HttpStatus.NOT_FOUND).build();
        }
    }
}
