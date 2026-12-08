package stirling.software.proprietary.security.controller.api;

import java.io.IOException;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import jakarta.annotation.security.RolesAllowed;
import jakarta.validation.constraints.NotNull;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.common.service.SignatureLogoStore;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;
import stirling.software.common.web.ResponseEntity;

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/admin/signature-logo")
@Tag(
        name = "Admin - Signature Logo",
        description = "Admin APIs for the logo faded behind visible certificate signatures")
@RequiredArgsConstructor
@RolesAllowed({"ROLE_ADMIN"})
public class SignatureLogoController {

    private final SignatureLogoStore signatureLogoStore;

    @POST
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(
            summary = "Set the signature logo",
            description =
                    "Replaces the Stirling PDF logo drawn faded behind visible certificate"
                            + " signatures with the organisation's. PNG or JPEG, up to 2 MB and 4096"
                            + " pixels on a side.")
    public ResponseEntity<Void> upload(@NotNull @RestForm("file") FileUpload fileUpload)
            throws IOException {
        MultipartFile file = MultipartFiles.of(fileUpload);
        SignatureLogoStore.requireUploadSize(file.getSize(), "logo");
        signatureLogoStore.save(file.getBytes());
        return ResponseEntity.noContent().build();
    }

    @DELETE
    @Operation(
            summary = "Reset the signature logo",
            description = "Visible certificate signatures go back to the Stirling PDF logo.")
    public ResponseEntity<Void> delete() throws IOException {
        signatureLogoStore.delete();
        return ResponseEntity.noContent().build();
    }
}
