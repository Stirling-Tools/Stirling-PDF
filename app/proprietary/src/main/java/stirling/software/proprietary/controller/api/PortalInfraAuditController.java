package stirling.software.proprietary.controller.api;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestQuery;

import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.audit.PortalAuditScope;
import stirling.software.proprietary.audit.PortalAuditScopeResolver;
import stirling.software.proprietary.model.api.audit.InfraAuditLogResponse;
import stirling.software.proprietary.security.config.EnterpriseEndpoint;
import stirling.software.proprietary.service.PortalInfraAuditService;

/** Serves the Infrastructure → Audit tab from real audit data, scoped and cached per caller. */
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
@EnterpriseEndpoint
public class PortalInfraAuditController {

    private final PortalInfraAuditService portalInfraAuditService;
    private final PortalAuditScopeResolver auditScopeResolver;

    // tier accepted for endpoint symmetry; ignored (audit log isn't tier-scoped).
    @GET
    @Path("/infrastructure/audit-log")
    @Operation(
            summary = "Infrastructure audit log",
            description = "Recent audit events shaped for the portal Infrastructure → Audit tab.")
    public ResponseEntity<InfraAuditLogResponse> getInfrastructureAuditLog(@RestQuery String tier) {
        PortalAuditScope scope = auditScopeResolver.resolve();
        if (!scope.allowed()) {
            // Return 403 (not throw) so the tab shows its access message, not a generic 500.
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }
        InfraAuditLogResponse body =
                scope.fullServer()
                        ? portalInfraAuditService.serverAuditLog()
                        : portalInfraAuditService.scopedAuditLog(
                                scope.cacheKey(), scope.principals());
        return ResponseEntity.ok(body);
    }
}
