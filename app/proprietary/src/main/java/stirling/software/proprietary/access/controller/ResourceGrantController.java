package stirling.software.proprietary.access.controller;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestPath;
import org.jboss.resteasy.reactive.RestQuery;

import jakarta.annotation.security.RolesAllowed;
import jakarta.validation.constraints.NotNull;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.access.model.AccessPermission;
import stirling.software.proprietary.access.model.PrincipalType;
import stirling.software.proprietary.access.model.ResourceGrant;
import stirling.software.proprietary.access.model.ResourceType;
import stirling.software.proprietary.access.service.ResourceAccessService;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.repository.TeamRepository;

/** Admin endpoints to grant/revoke access to gated resources (the portal, integration configs). */
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/admin/access")
@RequiredArgsConstructor
@RolesAllowed({"ROLE_ADMIN"})
@Tag(name = "Access Control", description = "Manage resource access grants (portal, integrations)")
public class ResourceGrantController {

    private final ResourceAccessService accessService;
    private final UserRepository userRepository;
    private final TeamRepository teamRepository;

    @GET
    @Path("/grants")
    public ResponseEntity<?> list(
            @NotNull @RestQuery ResourceType resourceType,
            @RestQuery @DefaultValue("") String resourceId) {
        List<ResourceGrant> grants = accessService.listGrants(resourceType, resourceId);
        return ResponseEntity.ok(grants.stream().map(this::toDto).toList());
    }

    @GET
    @Path("/grants/by-principal")
    public ResponseEntity<?> listByPrincipal(
            @NotNull @RestQuery PrincipalType principalType, @NotNull @RestQuery Long principalId) {
        List<ResourceGrant> grants =
                accessService.listGrantsForPrincipal(principalType, principalId);
        return ResponseEntity.ok(grants.stream().map(this::toDto).toList());
    }

    @POST
    @Path("/grants")
    public ResponseEntity<?> create(GrantRequest request) {
        User admin =
                stirling.software.common.security.SecurityContextHolder.currentPrincipal(
                        User.class);
        if (request.resourceType() == null
                || request.principalType() == null
                || request.principalId() == null) {
            return ResponseEntity.badRequest()
                    .body(
                            Map.of(
                                    "error",
                                    "resourceType, principalType and principalId are required"));
        }
        // PORTAL is a singleton (empty resourceId); every other type must name a resource.
        boolean portal = request.resourceType() == ResourceType.PORTAL;
        if (!portal && (request.resourceId() == null || request.resourceId().isBlank())) {
            return ResponseEntity.badRequest()
                    .body(Map.of("error", "resourceId is required for " + request.resourceType()));
        }
        Long principalId = request.principalId();
        String principalError = validatePrincipalExists(request.principalType(), principalId);
        if (principalError != null) {
            return ResponseEntity.badRequest().body(Map.of("error", principalError));
        }
        AccessPermission permission =
                request.permission() == null ? AccessPermission.USE : request.permission();
        String resourceId = portal ? "" : request.resourceId();
        ResourceGrant grant =
                accessService.grant(
                        request.resourceType(),
                        resourceId,
                        request.principalType(),
                        principalId,
                        permission,
                        admin);
        return ResponseEntity.ok(toDto(grant));
    }

    @DELETE
    @Path("/grants/{id}")
    public ResponseEntity<?> delete(@RestPath Long id) {
        accessService.revoke(id);
        return ResponseEntity.ok(Map.of("message", "Grant revoked"));
    }

    // Rejects grants to nonexistent principals (dead rows otherwise).
    private String validatePrincipalExists(PrincipalType type, Long id) {
        return switch (type) {
            case USER -> userRepository.existsById(id) ? null : "User " + id + " does not exist";
            case TEAM -> teamRepository.existsById(id) ? null : "Team " + id + " does not exist";
        };
    }

    private Map<String, Object> toDto(ResourceGrant g) {
        Map<String, Object> m = new HashMap<>();
        m.put("id", g.getId());
        m.put("resourceType", g.getResourceType());
        m.put("resourceId", g.getResourceId());
        m.put("principalType", g.getPrincipalType());
        m.put("principalId", g.getPrincipalId());
        m.put("permission", g.getPermission());
        m.put("createdAt", g.getCreatedAt());
        return m;
    }

    /** Request body for creating a grant. */
    public record GrantRequest(
            ResourceType resourceType,
            String resourceId,
            PrincipalType principalType,
            Long principalId,
            AccessPermission permission) {}
}
