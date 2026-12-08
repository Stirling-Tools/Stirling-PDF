package stirling.software.proprietary.integration.controller;

import java.util.List;

import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestPath;

import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.PUT;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.common.security.PreAuthorize;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ResponseStatusException;
import stirling.software.proprietary.integration.dto.IntegrationConfigRequest;
import stirling.software.proprietary.integration.dto.IntegrationConfigResponse;
import stirling.software.proprietary.integration.service.IntegrationConfigService;
import stirling.software.proprietary.security.model.User;

/** CRUD for S3/MCP/API integration configs. Secrets are never returned. */
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/integrations")
@RequiredArgsConstructor
// Portal-exclusive: server-side portal-access boundary, not just isAuthenticated. Per-config
// ownership is still enforced in the service layer.
@PreAuthorize("@resourceAccess.canUsePortal()")
@Tag(name = "Integrations", description = "Manage S3/MCP/API integration configurations")
public class IntegrationConfigController {

    private final IntegrationConfigService service;

    @GET
    public ResponseEntity<List<IntegrationConfigResponse>> list() {
        User user =
                stirling.software.common.security.SecurityContextHolder.currentPrincipal(
                        User.class);
        requireUser(user);
        return ResponseEntity.ok(
                service.listVisible(user).stream().map(c -> service.toResponse(c, user)).toList());
    }

    @POST
    public ResponseEntity<IntegrationConfigResponse> create(IntegrationConfigRequest request) {
        User user =
                stirling.software.common.security.SecurityContextHolder.currentPrincipal(
                        User.class);
        requireUser(user);
        return ResponseEntity.ok(service.toResponse(service.create(request, user), user));
    }

    /**
     * What this caller may set up, so the UI offers the vendor presets and the free-form "custom
     * API" option only to those who can actually use them. The answer is computed here rather than
     * inferred client-side: hiding a button is presentation, and the service still refuses the call
     * regardless of what the client believed.
     */
    @GET
    @Path("/capabilities")
    public ResponseEntity<IntegrationCapabilitiesResponse> capabilities() {
        User user =
                stirling.software.common.security.SecurityContextHolder.currentPrincipal(
                        User.class);
        requireUser(user);
        return ResponseEntity.ok(
                new IntegrationCapabilitiesResponse(service.canAuthorCustomApi(user)));
    }

    /**
     * @param customApi whether the caller may author a free-form API integration
     */
    public record IntegrationCapabilitiesResponse(boolean customApi) {}

    @GET
    @Path("/{id}")
    public ResponseEntity<IntegrationConfigResponse> get(@RestPath Long id) {
        User user =
                stirling.software.common.security.SecurityContextHolder.currentPrincipal(
                        User.class);
        requireUser(user);
        return ResponseEntity.ok(service.toResponse(service.getForUse(id, user), user));
    }

    @PUT
    @Path("/{id}")
    public ResponseEntity<IntegrationConfigResponse> update(
            @RestPath Long id, IntegrationConfigRequest request) {
        User user =
                stirling.software.common.security.SecurityContextHolder.currentPrincipal(
                        User.class);
        requireUser(user);
        return ResponseEntity.ok(service.toResponse(service.update(id, request, user), user));
    }

    @DELETE
    @Path("/{id}")
    public ResponseEntity<Void> delete(@RestPath Long id) {
        User user =
                stirling.software.common.security.SecurityContextHolder.currentPrincipal(
                        User.class);
        requireUser(user);
        service.delete(id, user);
        return ResponseEntity.noContent().build();
    }

    private void requireUser(User user) {
        if (user == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
    }
}
