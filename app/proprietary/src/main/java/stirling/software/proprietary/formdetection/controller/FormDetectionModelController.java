package stirling.software.proprietary.formdetection.controller;

import org.apache.commons.lang3.StringUtils;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestQuery;

import jakarta.annotation.security.RolesAllowed;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.Data;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.formdetection.model.ModelStatusResponse;
import stirling.software.proprietary.formdetection.service.FormDetectionModelManager;

/**
 * Admin lifecycle for the detection model. Uses the never-gated {@code form-detection-model} key so
 * install and status stay reachable while {@code form-detection} itself is disabled.
 */
@Slf4j
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/form/form-detection-model")
@RequiredArgsConstructor
@Tag(name = "Auto Form Detection")
public class FormDetectionModelController {

    private final FormDetectionModelManager manager;

    @GET
    @Path("/status")
    @RolesAllowed({"ROLE_ADMIN"})
    @Operation(summary = "Auto Form Detection model status, progress and catalog")
    public ResponseEntity<ModelStatusResponse> status() {
        return ResponseEntity.ok(manager.status());
    }

    @POST
    @Path("/install")
    @RolesAllowed({"ROLE_ADMIN"})
    @Operation(summary = "Install (download + checksum-verify) a catalog model")
    public ResponseEntity<ModelStatusResponse> install(InstallRequest request) {
        if (request == null || StringUtils.isBlank(request.getModelId())) {
            ModelStatusResponse s = manager.status();
            s.setError("modelId is required");
            return ResponseEntity.badRequest().body(s);
        }
        try {
            manager.startInstall(request.getModelId());
            return ResponseEntity.accepted().body(manager.status());
        } catch (IllegalStateException e) {
            ModelStatusResponse s = manager.status();
            s.setError(e.getMessage());
            return ResponseEntity.status(HttpStatus.CONFLICT).body(s);
        } catch (IllegalArgumentException e) {
            ModelStatusResponse s = manager.status();
            s.setError(e.getMessage());
            return ResponseEntity.badRequest().body(s);
        }
    }

    @DELETE
    @RolesAllowed({"ROLE_ADMIN"})
    @Operation(summary = "Uninstall a model")
    public ResponseEntity<ModelStatusResponse> delete(@RestQuery String modelId) {
        try {
            manager.deleteModel(modelId);
            return ResponseEntity.ok(manager.status());
        } catch (IllegalStateException e) {
            ModelStatusResponse s = manager.status();
            s.setError(e.getMessage());
            return ResponseEntity.status(HttpStatus.CONFLICT).body(s);
        }
    }

    @POST
    @Path("/config")
    @RolesAllowed({"ROLE_ADMIN"})
    @Operation(summary = "Update the feature on/off switch")
    public ResponseEntity<ModelStatusResponse> config(ConfigRequest request) {
        if (request == null) {
            return ResponseEntity.badRequest().body(manager.status());
        }
        try {
            if (request.getEnabled() != null) {
                manager.setEnabled(request.getEnabled());
            }
            return ResponseEntity.ok(manager.status());
        } catch (IllegalArgumentException e) {
            ModelStatusResponse s = manager.status();
            s.setError(e.getMessage());
            return ResponseEntity.badRequest().body(s);
        }
    }

    @Data
    public static class ConfigRequest {
        /** Master on/off; {@code null} leaves it unchanged. */
        private Boolean enabled;
    }

    @Data
    public static class InstallRequest {
        private String modelId;
    }
}
