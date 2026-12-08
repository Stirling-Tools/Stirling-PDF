package stirling.software.saas.accountlink;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.annotation.security.RolesAllowed;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.core.Context;
import org.jboss.resteasy.reactive.RestPath;
import stirling.software.common.annotations.api.HiddenApi;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Optional;

import stirling.software.common.annotations.ConditionalOnProperty;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.security.Authentication;


import jakarta.servlet.http.HttpServletRequest;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.saas.accountlink.LeaderTeamResolver.LeaderTeam;

/** Browser-mediated "connect this server" handshake. */
@Slf4j
@HiddenApi

@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/account-link/connect")
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@ConditionalOnProperty(name = "stirling.billing.account-link.enabled", havingValue = "true")
public class ConnectController {

    /** Same headers the device-credential filter uses on the {@code /api/v1/instance} paths. */
    static final String HEADER_DEVICE_ID = "X-Device-Id";

    static final String HEADER_DEVICE_SECRET = "X-Device-Secret";

    /** Frontend route serving the approval page. */
    static final String LINK_PATH = "/link";

    private final ConnectRequestService service;
    private final LeaderTeamResolver leaderTeams;
    private final AccountLinkService accountLinkService;
    private final ApplicationProperties applicationProperties;

    public ConnectController(
            ConnectRequestService service,
            LeaderTeamResolver leaderTeams,
            AccountLinkService accountLinkService,
            ApplicationProperties applicationProperties) {
        this.service = service;
        this.leaderTeams = leaderTeams;
        this.accountLinkService = accountLinkService;
        this.applicationProperties = applicationProperties;
    }

    /** Sent by the instance's own backend, before it holds any credential. */
    public record CreateBody(String name, String callbackUrl, String nonce, String claimSecret) {}

    /** {@code authorizeUrl} is where the instance should send its admin. */
    public record CreateResponse(String requestId, int expiresIn, String authorizeUrl) {}

    /** What the approval page renders. */
    public record ViewResponse(
            String requestId,
            String name,
            String callbackOrigin,
            boolean insecureTransport,
            String mode,
            String status,
            boolean canApprove,
            boolean canDeny) {}

    /** Where the approver's browser goes next, and the correlator the instance is waiting on. */
    public record ApproveResponse(String callbackUrl, String nonce) {}

    public record ClaimBody(String requestId, String claimSecret) {}

    public record ClaimResponse(String deviceId, String deviceSecret, Long teamId) {}

    /** Opens a handshake. */
    @POST
    @Path("/request")
    @stirling.software.common.web.OptionalBody
    public ResponseEntity<?> request(CreateBody body,
            @Context HttpServletRequest http) {
        if (body == null) {
            return ResponseEntity.badRequest().body(Map.of("error", "BAD_REQUEST"));
        }
        String deviceId = http.getHeader(HEADER_DEVICE_ID);
        String deviceSecret = http.getHeader(HEADER_DEVICE_SECRET);
        boolean reauthRequested = deviceId != null || deviceSecret != null;

        ConnectRequestService.CreateResult result;
        if (reauthRequested) {
            Optional<LinkedInstance> instance =
                    accountLinkService.resolveActiveInstance(deviceId, deviceSecret);
            result =
                    service.createReauth(
                            body.name(),
                            body.callbackUrl(),
                            body.nonce(),
                            body.claimSecret(),
                            clientIp(http),
                            instance.map(LinkedInstance::getTeamId).orElse(null));
        } else {
            result =
                    service.create(
                            body.name(),
                            body.callbackUrl(),
                            body.nonce(),
                            body.claimSecret(),
                            clientIp(http));
        }
        if (result.isRejected()) {
            return switch (result.rejection()) {
                case RATE_LIMITED ->
                        ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                                .body(Map.of("error", "RATE_LIMITED"));
                case BAD_CALLBACK ->
                        ResponseEntity.badRequest().body(Map.of("error", "BAD_CALLBACK"));
                case BAD_NONCE -> ResponseEntity.badRequest().body(Map.of("error", "BAD_NONCE"));
                case BAD_SECRET -> ResponseEntity.badRequest().body(Map.of("error", "BAD_SECRET"));
                // A credential was offered and did not authenticate. Same answer as any other bad
                // credential, and deliberately not distinguishable from "revoked".
                case NOT_LINKED ->
                        ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                                .body(Map.of("error", "NOT_LINKED"));
            };
        }
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(
                        new CreateResponse(
                                result.requestId(),
                                result.expiresInSeconds(),
                                authorizeUrl(result.requestId(), http)));
    }

    /**
     * Where to send the admin to approve a handshake. {@code system.frontendUrl} is the web app's
     * own base URL, including any base path; without it the API's origin has to serve the app too.
     */
    private String authorizeUrl(String requestId, HttpServletRequest http) {
        String frontendUrl = applicationProperties.getSystem().getFrontendUrl();
        String base =
                frontendUrl != null && !frontendUrl.isBlank()
                        ? frontendUrl.strip().replaceAll("/+$", "")
                        : requestOrigin(http);
        return base
                + LINK_PATH
                + "?request="
                + URLEncoder.encode(requestId, StandardCharsets.UTF_8);
    }

    /** Scheme, host and context path as the browser reached us, honouring a reverse proxy. */
    private static String requestOrigin(HttpServletRequest request) {
        String proto = firstHop(request.getHeader("X-Forwarded-Proto"));
        String host = firstHop(request.getHeader("X-Forwarded-Host"));
        String scheme = proto != null ? proto : request.getScheme();
        // A forwarded host already carries its own port, if it needs one.
        String hostPort =
                host != null
                        ? host
                        : Origins.hostPort(
                                scheme, request.getServerName(), request.getServerPort());
        String context = request.getContextPath() == null ? "" : request.getContextPath();
        return scheme + "://" + hostPort + context;
    }

    private static String firstHop(String headerValue) {
        if (headerValue == null || headerValue.isBlank()) {
            return null;
        }
        String first = headerValue.split(",")[0].strip();
        return first.isEmpty() ? null : first;
    }

    /** Detail for the approval page. */
    @GET
    @Path("/{requestId}")
    @RolesAllowed({"**"})
    public ResponseEntity<ViewResponse> view(@RestPath String requestId) {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        return service.lookup(requestId)
                .map(
                        v -> {
                            LeaderTeam caller = leaderTeams.resolve(auth);
                            boolean reauth = v.mode() == ConnectRequest.Mode.REAUTH;
                            boolean canApprove =
                                    !caller.isError()
                                            && (!reauth || v.isLinkedTeam(caller.teamId()));
                            boolean canDeny = !reauth && !caller.isError();
                            return ResponseEntity.ok(
                                    new ViewResponse(
                                            v.requestId(),
                                            v.name(),
                                            v.callbackOrigin(),
                                            v.insecureTransport(),
                                            v.mode().name(),
                                            v.status().name(),
                                            canApprove,
                                            canDeny));
                        })
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    /** Approves a handshake. */
    @POST
    @Path("/{requestId}/approve")
    @RolesAllowed({"**"})
    public ResponseEntity<?> approve(@RestPath String requestId) {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        Optional<ConnectRequestService.ConnectView> view = service.lookup(requestId);
        if (view.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        LeaderTeam lt = leaderTeams.resolve(auth);
        if (lt.isError()) {
            return ResponseEntity.status(lt.error()).build();
        }
        ConnectRequestService.ApproveResult result =
                service.approve(requestId, lt.teamId(), lt.userId());
        if (result.isRejected()) {
            return switch (result.rejection()) {
                // Named separately so the page can say "you are signed in to a different account"
                // rather than implying the request itself was bad.
                case WRONG_ACCOUNT ->
                        ResponseEntity.status(HttpStatus.CONFLICT)
                                .body(Map.of("error", "WRONG_ACCOUNT"));
                case UNAVAILABLE -> ResponseEntity.notFound().build();
            };
        }
        return ResponseEntity.ok(
                new ApproveResponse(result.target().callbackUrl(), result.target().nonce()));
    }

    @POST
    @Path("/{requestId}/deny")
    @RolesAllowed({"**"})
    public ResponseEntity<Void> deny(@RestPath String requestId) {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        LeaderTeam lt = leaderTeams.resolve(auth);
        if (lt.isError()) {
            return ResponseEntity.status(lt.error()).build();
        }
        return service.deny(requestId)
                ? ResponseEntity.noContent().build()
                : ResponseEntity.notFound().build();
    }

    /** Collects the device credential. */
    @POST
    @Path("/claim")
    @stirling.software.common.web.OptionalBody
    public ResponseEntity<?> claim(ClaimBody body) {
        if (body == null) {
            return ResponseEntity.badRequest().body(Map.of("error", "BAD_REQUEST"));
        }
        ConnectRequestService.ClaimResult result =
                service.claim(body.requestId(), body.claimSecret());
        return switch (result.outcome()) {
            case GRANTED ->
                    ResponseEntity.ok(
                            new ClaimResponse(
                                    result.deviceId(), result.deviceSecret(), result.teamId()));
            // A re-authentication carries no credential: the instance already has one. It only
            // needs to know the browser leg succeeded, and which team it was confirmed against.
            case CONFIRMED ->
                    ResponseEntity.ok(Map.of("status", "confirmed", "teamId", result.teamId()));
            case PENDING ->
                    ResponseEntity.status(HttpStatus.ACCEPTED).body(Map.of("status", "pending"));
            case REJECTED -> ResponseEntity.badRequest().body(Map.of("error", "CONNECT_REJECTED"));
        };
    }

    /**
     * Source address for the creation cap.
     *
     * <p>Deliberately not reading {@code X-Forwarded-For}: the caller sets it, so keying a cap on
     * it lets one rotate fake addresses and have no cap at all. {@code
     * server.forward-headers-strategy} is NATIVE, so the container has already resolved the real
     * client from trusted proxies.
     */
    private static String clientIp(HttpServletRequest request) {
        String remote = request.getRemoteAddr();
        return remote == null || remote.length() <= 45 ? remote : remote.substring(0, 45);
    }
}
