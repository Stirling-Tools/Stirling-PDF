package stirling.software.saas.accountlink;

import stirling.software.common.annotations.api.HiddenApi;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.annotation.security.RolesAllowed;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.core.Context;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.jboss.resteasy.reactive.RestHeader;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

import org.eclipse.microprofile.config.inject.ConfigProperty;
import stirling.software.common.annotations.ConditionalOnProperty;
import stirling.software.common.web.HttpHeaders;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.security.Authentication;
import stirling.software.common.web.StreamingResponseBody;

import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import jakarta.servlet.http.HttpServletRequest;

import lombok.extern.slf4j.Slf4j;

import stirling.software.saas.accountlink.InstanceAiGatewayService.EngineReply;
import stirling.software.saas.payg.cap.RequiresFeature;
import stirling.software.saas.payg.model.FeatureGate;

/**
 * The AI engine as a linked self-hosted server sees it. Mounted under {@code /api/v1/instance}, the
 * only prefix the device credential authenticates on, so a leaked one reaches nothing user-facing.
 */
@Slf4j

@stirling.software.common.annotations.HttpEndpoint
@Path(InstanceAiController.PREFIX)
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@ConditionalOnProperty(name = "stirling.billing.account-link.enabled", havingValue = "true")
@HiddenApi
@Tag(name = "Instance AI")
// Same plan gate as SaaS AI. The charge interceptor skips routes without multipart input, so
// InstanceAiUsageService stays the only meter.
@RequiresFeature(FeatureGate.AI_SUPPORT)
public class InstanceAiController {

    static final String PREFIX = "/api/v1/instance/ai";

    private final InstanceAiGatewayService gateway;
    private final InstanceAiUsageService usageService;
    private final boolean sharingEnabled;

    public InstanceAiController(
            InstanceAiGatewayService gateway,
            InstanceAiUsageService usageService,
            @ConfigProperty(name = "stirling.cloud-ai.sharing-enabled", defaultValue = "false") boolean sharingEnabled) {
        this.gateway = gateway;
        this.usageService = usageService;
        this.sharingEnabled = sharingEnabled;
    }

    /** Answers even with sharing off, so an instance can tell switched off from down. */
    @GET
    @Path("/status")
    @RolesAllowed({"ROLE_LINKED_INSTANCE"})
    public InstanceAiStatus status() {
        return new InstanceAiStatus(sharingEnabled, sharingEnabled && gateway.engineReachable());
    }

    public record InstanceAiStatus(boolean sharingEnabled, boolean engineReachable) {}

    @GET
    @Path("/{path: .*}")
    @RolesAllowed({"ROLE_LINKED_INSTANCE"})
    public ResponseEntity<StreamingResponseBody> get(@Context HttpServletRequest request,
            @RestHeader("X-User-Id") String instanceUserId)
            throws IOException, InterruptedException {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        return proxy("GET", request, auth, instanceUserId, null);
    }

    @POST
    @Path("/{path: .*}")
    @RolesAllowed({"ROLE_LINKED_INSTANCE"})
    public ResponseEntity<StreamingResponseBody> post(@Context HttpServletRequest request,
            @RestHeader("X-User-Id") String instanceUserId,
            String body)
            throws IOException, InterruptedException {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        return proxy("POST", request, auth, instanceUserId, body);
    }

    @DELETE
    @Path("/{path: .*}")
    @RolesAllowed({"ROLE_LINKED_INSTANCE"})
    public ResponseEntity<StreamingResponseBody> delete(@Context HttpServletRequest request,
            @RestHeader("X-User-Id") String instanceUserId)
            throws IOException, InterruptedException {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        return proxy("DELETE", request, auth, instanceUserId, null);
    }

    // Declared as StreamingResponseBody because Spring picks the writer from the declared type;
    // behind ResponseEntity<?> a streamed reply fell through to the converters and answered 500.
    private ResponseEntity<StreamingResponseBody> proxy(
            String method,
            HttpServletRequest request,
            Authentication auth,
            String instanceUserId,
            String body)
            throws IOException, InterruptedException {
        if (!(auth instanceof LinkedInstanceAuthenticationToken token)) {
            // hasRole already guarantees this; never leak a non-instance principal into the owner.
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        if (!sharingEnabled) {
            byte[] message =
                    "Stirling Cloud AI sharing is not enabled on this deployment."
                            .getBytes(StandardCharsets.UTF_8);
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .contentType(MediaType.TEXT_PLAIN)
                    .body(out -> out.write(message));
        }
        String enginePath = enginePathOf(request);
        EngineReply reply =
                gateway.forward(
                        method,
                        enginePath,
                        request.getQueryString(),
                        body,
                        token.getInstanceId(),
                        instanceUserId);
        // Billed on the status, before the body, so a client leaving mid-stream is still charged.
        if (reply.status() < 400) {
            recordCallQuietly(token, enginePath);
        }
        return ResponseEntity.status(reply.status())
                .header(HttpHeaders.CONTENT_TYPE, reply.contentType())
                .body(out -> copy(reply.body(), out));
    }

    // Flushed per chunk so orchestrator progress frames arrive as the engine emits them.
    private static void copy(InputStream in, OutputStream out) throws IOException {
        try (in) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) != -1) {
                out.write(buffer, 0, read);
                out.flush();
            }
        }
    }

    /** Never fails the call: the engine already did the work, so a lost row is a billing gap. */
    private void recordCallQuietly(LinkedInstanceAuthenticationToken token, String enginePath) {
        try {
            usageService.recordCall(token.getTeamId(), token.getInstanceId(), enginePath);
        } catch (RuntimeException e) {
            log.warn(
                    "Cloud AI usage not recorded for instance {} on {}",
                    token.getInstanceId(),
                    enginePath,
                    e);
        }
    }

    private static String enginePathOf(HttpServletRequest request) {
        String uri = request.getRequestURI();
        String context = request.getContextPath();
        String path =
                context != null && !context.isEmpty() && uri.startsWith(context)
                        ? uri.substring(context.length())
                        : uri;
        return path.substring(PREFIX.length());
    }
}
