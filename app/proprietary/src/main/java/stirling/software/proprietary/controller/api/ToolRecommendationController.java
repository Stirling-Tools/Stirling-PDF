package stirling.software.proprietary.controller.api;

import java.util.List;
import java.util.Optional;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestQuery;

import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.OptionalBean;
import stirling.software.common.service.UserServiceInterface;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.service.ToolRecommendationService;
import stirling.software.proprietary.service.ToolRecommendationService.ToolRecommendation;
import stirling.software.proprietary.service.ToolRecommendationService.ToolWorkflow;
import stirling.software.proprietary.service.ToolUsageTrackingService;

/**
 * Records tool completions and serves the dynamic "recommended tools" list. Available on every
 * license tier, and only ever for a user the server itself authenticated.
 *
 * <p>With login disabled there is no such user, so both endpoints answer 501 and the browser falls
 * back to the curated list. Keying rows on a browser-declared identity instead would hand an
 * unauthenticated caller an unbounded set of principals to write rows under, and the ranking it
 * bought would be per-browser anyway - which is what the curated list already gives for free.
 */
@Slf4j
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
public class ToolRecommendationController {

    private final ToolUsageTrackingService trackingService;
    private final ToolRecommendationService recommendationService;
    @OptionalBean private final Optional<UserServiceInterface> userService;

    public record RecommendationsResponse(List<ToolRecommendation> recommendations) {}

    public record WorkflowsResponse(List<ToolWorkflow> workflows) {}

    /**
     * @param priorChains the tools already applied to each input document, oldest step first and
     *     excluding this run - one entry per input document, empty for a fresh upload.
     */
    public record UsageRequest(String toolKey, List<List<String>> priorChains) {}

    @GET
    @Path("/tool-recommendations")
    @Operation(
            summary = "Get recommended tools",
            description =
                    "Returns tools ranked by usage patterns: what this user, their team, and the"
                            + " whole install use, weighted towards what typically follows the"
                            + " current tool. Answers 501 when the install records no usage, or"
                            + " when login is disabled and there is no user to rank for.")
    public ResponseEntity<RecommendationsResponse> getRecommendations(
            @RestQuery String currentTool, @RestQuery @DefaultValue("6") int limit) {
        String principal = currentPrincipal();
        if (principal == null || !trackingService.isRecordingEnabled()) {
            return ResponseEntity.status(HttpStatus.NOT_IMPLEMENTED).build();
        }
        String context = trackingService.isKnownToolKey(currentTool) ? currentTool : null;
        try {
            return ResponseEntity.ok(
                    new RecommendationsResponse(
                            recommendationService.getRecommendations(principal, context, limit)));
        } catch (Exception e) {
            // Recommendations are advisory; never break the UI over them.
            log.warn("Failed to compute tool recommendations: {}", e.getMessage());
            return ResponseEntity.ok(new RecommendationsResponse(List.of()));
        }
    }

    @GET
    @Path("/tool-recommendations/workflows")
    @Operation(
            summary = "Get repeated tool workflows",
            description =
                    "Returns the tool sequences most often applied to the same document, the"
                            + " caller's own first, then their team's and the install's. Answers"
                            + " 501 when the install records no usage, or when login is disabled.")
    public ResponseEntity<WorkflowsResponse> getWorkflows(
            @RestQuery @DefaultValue("2") int minLength, @RestQuery @DefaultValue("6") int limit) {
        String principal = currentPrincipal();
        if (principal == null || !trackingService.isRecordingEnabled()) {
            return ResponseEntity.status(HttpStatus.NOT_IMPLEMENTED).build();
        }
        try {
            return ResponseEntity.ok(
                    new WorkflowsResponse(
                            recommendationService.getWorkflows(principal, minLength, limit)));
        } catch (Exception e) {
            log.warn("Failed to compute tool workflows: {}", e.getMessage());
            return ResponseEntity.ok(new WorkflowsResponse(List.of()));
        }
    }

    @POST
    @Path("/tool-recommendations/usage")
    @Operation(
            summary = "Record a completed tool run",
            description =
                    "Safe to call fire-and-forget after every tool completion. priorChains carries"
                            + " what each input document had already been through, so transitions"
                            + " and workflows follow the file rather than the click order.")
    public ResponseEntity<Void> recordUsage(UsageRequest request) {
        if (request == null || !trackingService.isKnownToolKey(request.toolKey())) {
            return ResponseEntity.badRequest().build();
        }
        String principal = currentPrincipal();
        if (principal == null || !trackingService.isRecordingEnabled()) {
            // 501 latches the client, so an install that records nothing stops receiving posts.
            return ResponseEntity.status(HttpStatus.NOT_IMPLEMENTED).build();
        }
        trackingService.recordUsage(principal, request.toolKey(), request.priorChains());
        return ResponseEntity.noContent().build();
    }

    /** The authenticated username, or null when nobody is signed in. */
    private String currentPrincipal() {
        return userService
                .map(UserServiceInterface::getCurrentUsername)
                .filter(name -> !name.isBlank() && !"anonymousUser".equals(name))
                .orElse(null);
    }
}
