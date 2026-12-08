package stirling.software.saas.payg.policy.admin;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.annotation.security.RolesAllowed;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.PUT;
import jakarta.ws.rs.Path;
import org.jboss.resteasy.reactive.RestPath;
import stirling.software.common.annotations.api.HiddenApi;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;

import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.saas.payg.policy.PricingPolicy;
import stirling.software.saas.payg.policy.PricingPolicyService;
import stirling.software.saas.payg.policy.admin.PolicyDtos.CreatePolicyRequest;
import stirling.software.saas.payg.policy.admin.PolicyDtos.PolicyResponse;
import stirling.software.saas.payg.policy.admin.PolicyDtos.TeamOverrideRequest;

/**
 * Admin-only CRUD for {@link PricingPolicy} rows + per-team override + default-promotion. Every
 * mutation routes through {@link PricingPolicyService} so the cache invalidation event is published
 * exactly once per mutation, after commit. Reads return live data (no cache) so admins always see
 * their own write.
 *
 * <p>Path namespace {@code /api/v1/admin/payg/...} matches the design's other admin endpoints
 * (cap-setting, cohort migration). Every endpoint requires {@code ROLE_ADMIN}.
 */
@HiddenApi

@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/admin/payg")
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@Tag(name = "PAYG Admin — Pricing Policy", description = "Admin CRUD for pricing policies")
@RequiredArgsConstructor
@Slf4j
public class PricingPolicyAdminController {

    private final PricingPolicyService policyService;

    @GET
    @Path("/policies")
    @RolesAllowed({"ROLE_ADMIN"})
    @Operation(summary = "List all pricing policies (admin)")
    public ResponseEntity<List<PolicyResponse>> listPolicies() {
        return ResponseEntity.ok(
                policyService.listAll().stream().map(PolicyResponse::from).toList());
    }

    @GET
    @Path("/policies/{policyId}")
    @RolesAllowed({"ROLE_ADMIN"})
    @Operation(summary = "Get a single pricing policy by id (admin)")
    public ResponseEntity<PolicyResponse> getPolicy(@RestPath Long policyId) {
        return policyService
                .findById(policyId)
                .map(p -> ResponseEntity.ok(PolicyResponse.from(p)))
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    @POST
    @Path("/policies")
    @RolesAllowed({"ROLE_ADMIN"})
    @Operation(
            summary = "Create a new pricing policy (admin)",
            description =
                    "Creates a non-default policy. To promote to default, call set-default after"
                            + " creation.")
    public ResponseEntity<?> createPolicy(CreatePolicyRequest req) {
        try {
            PricingPolicy draft = mapCreateRequest(req);
            PricingPolicy saved = policyService.create(draft);
            return ResponseEntity.status(HttpStatus.CREATED).body(PolicyResponse.from(saved));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(error(e.getMessage()));
        }
    }

    @POST
    @Path("/policies/{policyId}/set-default")
    @RolesAllowed({"ROLE_ADMIN"})
    @Operation(
            summary = "Promote a policy to default (admin)",
            description =
                    "Atomically clears the existing default flag and sets this row's flag."
                            + " Teams without an override use the default.")
    public ResponseEntity<?> setDefault(@RestPath Long policyId) {
        try {
            PricingPolicy promoted = policyService.setDefault(policyId);
            return ResponseEntity.ok(PolicyResponse.from(promoted));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(error(e.getMessage()));
        }
    }

    @PUT
    @Path("/teams/{teamId}/policy-override")
    @RolesAllowed({"ROLE_ADMIN"})
    @Operation(
            summary = "Set or clear a team's per-team pricing-policy override (admin)",
            description =
                    "Payload {policyId: <id>} sets the override; {policyId: null} clears it"
                            + " (team falls back to default).")
    public ResponseEntity<?> setTeamOverride(@RestPath Long teamId,
            TeamOverrideRequest req) {
        try {
            policyService.setTeamOverride(teamId, req == null ? null : req.policyId());
            return ResponseEntity.noContent().build();
        } catch (IllegalArgumentException | IllegalStateException e) {
            HttpStatus status =
                    e instanceof IllegalStateException
                            ? HttpStatus.NOT_FOUND
                            : HttpStatus.BAD_REQUEST;
            return ResponseEntity.status(status).body(error(e.getMessage()));
        }
    }

    @GET
    @Path("/teams/{teamId}/effective-policy")
    @RolesAllowed({"ROLE_ADMIN"})
    @Operation(
            summary = "Read the effective policy for a team (admin)",
            description =
                    "Returns the override if set, else the default. Bypasses the read cache so"
                            + " admins always see the latest state.")
    public ResponseEntity<PolicyResponse> getEffectivePolicy(@RestPath Long teamId) {
        return ResponseEntity.ok(
                PolicyResponse.from(policyService.getEffectivePolicyUncached(teamId)));
    }

    private static PricingPolicy mapCreateRequest(CreatePolicyRequest req) {
        if (req == null) {
            throw new IllegalArgumentException("Request body required.");
        }
        if (req.version() == null || req.version().isBlank()) {
            throw new IllegalArgumentException("version is required.");
        }
        if (req.docPagesPerUnit() == null || req.docBytesPerUnit() == null) {
            throw new IllegalArgumentException("docPagesPerUnit and docBytesPerUnit are required.");
        }
        PricingPolicy p = new PricingPolicy();
        p.setVersion(req.version());
        p.setEffectiveFrom(req.effectiveFrom() != null ? req.effectiveFrom() : LocalDateTime.now());
        p.setEffectiveTo(req.effectiveTo());
        p.setDocPagesPerUnit(req.docPagesPerUnit());
        p.setDocBytesPerUnit(req.docBytesPerUnit());
        p.setMinChargeUnits(req.minChargeUnits() != null ? req.minChargeUnits() : 1);
        p.setFileUnitCap(req.fileUnitCap() != null ? req.fileUnitCap() : 1000);
        p.setStepLimits(
                req.stepLimits() != null ? new HashMap<>(req.stepLimits()) : new HashMap<>());
        p.setStripePriceIds(
                req.stripePriceIds() != null
                        ? new HashSet<>(req.stripePriceIds())
                        : new HashSet<>());
        p.setIsDefault(false);
        p.setNotes(req.notes());
        p.setCreatedBy(req.createdBy());
        if (req.teamIncludedUnits() != null && req.teamIncludedUnits() < 0) {
            throw new IllegalArgumentException("teamIncludedUnits must not be negative.");
        }
        p.setTeamIncludedUnits(req.teamIncludedUnits());
        return p;
    }

    private static java.util.Map<String, String> error(String message) {
        return java.util.Map.of("error", message == null ? "unknown" : message);
    }
}
