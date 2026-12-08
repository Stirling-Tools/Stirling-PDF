package stirling.software.proprietary.controller.api;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestPath;
import org.jboss.resteasy.reactive.RestQuery;

import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.model.api.apikey.CreateApiKeyRequest;
import stirling.software.proprietary.model.api.apikey.CreatedApiKeyDto;
import stirling.software.proprietary.model.api.apikey.PortalApiKeysResponse;
import stirling.software.proprietary.security.service.ApiKeyManagementService;

/**
 * Real backing for the portal Infrastructure → API Keys tab: list/create/revoke named, personal API
 * keys. Replaces the former portal-only mock endpoint. Not gated behind an Enterprise license - API
 * keys are a core auth feature available on every self-hosted instance.
 */
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/proprietary/ui-data")
@Tag(
        name = "Proprietary UI Data",
        description =
                """
                Enterprise user interface data services for commercial deployments and advanced business features.

                This endpoint group provides enhanced data services for commercial and enterprise features,
                supporting advanced business workflows and professional-grade functionality.

                Common use cases:
                • Enterprise-grade dashboards, multi-tenant deployment, and business intelligence
                • Organizational hierarchy management and commercial feature licensing
                • Professional support integration and advanced workflow automation

                Business applications:
                • ERP integration, CRM development, and executive reporting dashboards
                • Multi-subsidiary management, professional service delivery, and compliance interfaces

                Operational scenarios:
                • Large-scale deployment management and white-label solution development
                • Advanced system integration and commercial feature rollout

                Target users: Enterprise administrators, business analysts, and organizations utilizing
                commercial features and advanced business capabilities.
                """)
@RequiredArgsConstructor
public class PortalApiKeysController {

    private final ApiKeyManagementService apiKeyManagementService;

    // tier accepted for endpoint symmetry with the other infra tabs; ignored here.
    @GET
    @Path("/infrastructure/api-keys")
    @Operation(summary = "List API keys", description = "The caller's personal API keys.")
    public ResponseEntity<PortalApiKeysResponse> list(@RestQuery String tier) {
        return ResponseEntity.ok(apiKeyManagementService.listVisibleKeys());
    }

    @POST
    @Path("/infrastructure/api-keys")
    @Operation(
            summary = "Create an API key",
            description = "Mints a personal key and returns its one-time secret.")
    public ResponseEntity<CreatedApiKeyDto> create(CreateApiKeyRequest request) {
        return ResponseEntity.ok(apiKeyManagementService.createKey(request));
    }

    @DELETE
    @Path("/infrastructure/api-keys/{id}")
    @Operation(summary = "Revoke an API key", description = "Disables a key the caller owns.")
    public ResponseEntity<Void> revoke(@RestPath Long id) {
        apiKeyManagementService.revokeKey(id);
        return ResponseEntity.noContent().build();
    }
}
