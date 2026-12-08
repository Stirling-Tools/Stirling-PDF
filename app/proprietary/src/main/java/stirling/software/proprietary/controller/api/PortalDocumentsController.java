package stirling.software.proprietary.controller.api;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestQuery;

import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.common.security.PreAuthorize;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.audit.PortalAuditScope;
import stirling.software.proprietary.audit.PortalDocumentsScopeResolver;
import stirling.software.proprietary.model.api.documents.PortalDocumentsResponseDto;
import stirling.software.proprietary.service.PortalDocumentsService;

/**
 * Serves the portal Documents review queue, derived from real audit data and scoped per caller.
 *
 * <p>Open to every portal user (not Enterprise-gated): the Documents tab is a core Processor
 * feature. Access is enforced by {@code @resourceAccess.canUsePortal()}; visibility is then
 * resolved per deployment - self-hosted portal users see the whole server, SaaS users see their
 * team (see {@link PortalDocumentsScopeResolver}).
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
@PreAuthorize("@resourceAccess.canUsePortal()")
public class PortalDocumentsController {

    private final PortalDocumentsService portalDocumentsService;
    private final PortalDocumentsScopeResolver documentsScopeResolver;

    // tier accepted for mock-seam symmetry; ignored (queue isn't tier-scoped).
    @GET
    @Path("/documents")
    @Operation(
            summary = "Documents review queue",
            description = "Files processed through the org, derived from the audit trail.")
    public ResponseEntity<PortalDocumentsResponseDto> getDocuments(@RestQuery String tier) {
        PortalAuditScope scope = documentsScopeResolver.resolve();
        if (!scope.allowed()) {
            // SaaS caller with no team has nothing to show; surface an empty tab, not a 500.
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }
        PortalDocumentsResponseDto body =
                scope.fullServer()
                        ? portalDocumentsService.serverDocuments()
                        : portalDocumentsService.scopedDocuments(
                                scope.cacheKey(), scope.principals());
        return ResponseEntity.ok(body);
    }
}
