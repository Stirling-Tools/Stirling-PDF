package stirling.software.proprietary.accountlink;

import java.io.IOException;
import java.util.Map;

import io.quarkus.arc.properties.UnlessBuildProperty;

import jakarta.enterprise.inject.Instance;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.core.Context;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.ConditionalOnProperty;
import stirling.software.common.annotations.api.HiddenApi;
import stirling.software.common.security.PreAuthorize;
import stirling.software.common.util.Beans;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;

/**
 * Same-origin account-link surface on the self-hosted instance (combined billing).
 *
 * <p>Owner-only class-wide except {@link #linked()}: everything else is server-scoped, the
 * free-tier meter included. Other users learn of the wall from the {@code reason} on the 402.
 * Linking and unlinking recheck ownership under the service's lock.
 */
@Slf4j
@HiddenApi
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/account-link")
@UnlessBuildProperty(name = "stirling.flavor", stringValue = "saas", enableIfMissing = true)
@PreAuthorize("hasRole('ADMIN') and @orgOwnerService.isCurrentUser(authentication)")
@ConditionalOnProperty(
        name = "stirling.billing.account-link.enabled",
        havingValue = "true",
        matchIfMissing = true)
public class AccountLinkController {

    private final AccountLinkService service;
    private final ConnectService connectService;
    private final LocalUsageService localUsageService;
    private final FreeTierUsageService freeTierUsageService;
    private final Instance<UsageSyncService> syncServiceProvider;

    public AccountLinkController(
            AccountLinkService service,
            ConnectService connectService,
            LocalUsageService localUsageService,
            FreeTierUsageService freeTierUsageService,
            Instance<UsageSyncService> syncServiceProvider) {
        this.service = service;
        this.connectService = connectService;
        this.localUsageService = localUsageService;
        this.freeTierUsageService = freeTierUsageService;
        this.syncServiceProvider = syncServiceProvider;
    }

    /** {@code callbackUrl} is the portal telling us where its own callback route lives. */
    public record ConnectStartRequest(String name, String callbackUrl) {}

    /** {@code nonce} comes from the callback fragment the approval page redirected to. */
    public record ConnectCompleteRequest(String nonce) {}

    /**
     * Opens a browser-mediated link handshake and returns the approval URL to send the admin to.
     */
    @POST
    @Path("/connect/start")
    @stirling.software.common.web.OptionalBody
    public ResponseEntity<?> connectStart(
            ConnectStartRequest req, @Context HttpServletRequest http) {
        try {
            return ResponseEntity.ok(
                    connectService.start(req != null ? req.name() : null, callbackHint(req, http)));
        } catch (AccountLinkClient.UpstreamException e) {
            log.warn("Account-link connect rejected upstream: HTTP {}", e.status());
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
                    .body(java.util.Map.of("error", "CONNECT_FAILED"));
        } catch (IOException e) {
            // Same reasoning as /link: a transport message can carry the configured SaaS host.
            log.warn("Account-link connect failed (transport): {}", e.getMessage());
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
                    .body(java.util.Map.of("error", "CONNECT_FAILED"));
        }
    }

    /** Re-establishes the admin's SaaS session for a server that is already linked. */
    @POST
    @Path("/connect/reauth")
    @stirling.software.common.web.OptionalBody
    public ResponseEntity<?> connectReauth(
            ConnectStartRequest req, @Context HttpServletRequest http) {
        try {
            return ResponseEntity.ok(connectService.startReauth(callbackHint(req, http)));
        } catch (AccountLinkClient.UpstreamException e) {
            log.warn("Account-link reauth rejected upstream: HTTP {}", e.status());
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
                    .body(java.util.Map.of("error", "CONNECT_FAILED"));
        } catch (IOException e) {
            log.warn("Account-link reauth failed: {}", e.getMessage());
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
                    .body(java.util.Map.of("error", "CONNECT_FAILED"));
        }
    }

    /** Finishes the link, then reports seats after the credential transaction has committed. */
    @POST
    @Path("/connect/complete")
    @stirling.software.common.web.OptionalBody
    public ResponseEntity<ConnectService.ConnectStatus> connectComplete(
            ConnectCompleteRequest req) {
        ConnectService.ConnectStatus result =
                connectService.complete(req != null ? req.nonce() : null);
        if (result.phase() == ConnectService.Phase.LINKED) {
            UsageSyncService sync = Beans.getIfAvailable(syncServiceProvider);
            if (sync != null) {
                try {
                    sync.syncNow();
                } catch (RuntimeException e) {
                    log.warn("Initial account-link sync failed; the scheduled sync will retry", e);
                }
            }
        }
        return ResponseEntity.ok(result);
    }

    /** Everything we know about where the admin's browser is, for the callback. */
    private static ConnectService.CallbackHint callbackHint(
            ConnectStartRequest req, HttpServletRequest http) {
        return new ConnectService.CallbackHint(
                req != null ? req.callbackUrl() : null, http.getHeader("Origin"), baseUrlOf(http));
    }

    /**
     * This instance's base URL as the browser reached it, including any context path so a subpath
     * deployment builds a callback that actually resolves.
     */
    private static String baseUrlOf(HttpServletRequest request) {
        String forwardedProto = firstHop(request.getHeader("X-Forwarded-Proto"));
        String forwardedHost = firstHop(request.getHeader("X-Forwarded-Host"));
        String scheme = forwardedProto != null ? forwardedProto : request.getScheme();
        String hostPort;
        if (forwardedHost != null) {
            hostPort = forwardedHost;
        } else {
            int port = request.getServerPort();
            boolean defaultPort =
                    ("http".equals(scheme) && port == 80)
                            || ("https".equals(scheme) && port == 443);
            hostPort = defaultPort ? request.getServerName() : request.getServerName() + ":" + port;
        }
        String context = request.getContextPath() == null ? "" : request.getContextPath();
        return scheme + "://" + hostPort + context;
    }

    private static String firstHop(String headerValue) {
        if (headerValue == null || headerValue.isBlank()) {
            return null;
        }
        String first = headerValue.split(",", 2)[0].strip();
        return first.isEmpty() ? null : first;
    }

    @GET
    @Path("/status")
    public ResponseEntity<AccountLinkService.LinkStatus> status() {
        return ResponseEntity.ok(service.status());
    }

    /** Any admin, not only the owner: the AI settings page needs it and a bare flag is harmless. */
    @GET
    @Path("/linked")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<Map<String, Boolean>> linked() {
        return ResponseEntity.ok(Map.of("linked", service.isLinked()));
    }

    /** Refreshes cloud entitlement without changing the linked account. */
    @POST
    @Path("/recheck")
    public ResponseEntity<AccountLinkService.LinkStatus> recheck() {
        return ResponseEntity.ok(service.recheck());
    }

    @POST
    @Path("/unlink")
    public ResponseEntity<Void> unlink() {
        service.unlink();
        return ResponseEntity.noContent().build();
    }

    /**
     * Locally accrued usage not yet reported to SaaS — the portal adds it to the SaaS-synced spend
     * so "current usage" includes work done since the last daily sync.
     */
    @GET
    @Path("/usage")
    public ResponseEntity<LocalUsageService.LocalUsage> usage() {
        return ResponseEntity.ok(localUsageService.currentPeriodUnsynced());
    }

    /**
     * The instance's own monthly grant. Reported even while linked, where it is dormant but is what
     * unlinking resumes on.
     */
    @GET
    @Path("/free-tier")
    public ResponseEntity<FreeTierUsageService.FreeTierBalance> freeTier() {
        return ResponseEntity.ok(freeTierUsageService.balance());
    }

    /** Forces an immediate usage sync to SaaS — the same work the daily scheduler does. */
    @POST
    @Path("/sync-now")
    public ResponseEntity<Void> syncNow() {
        UsageSyncService sync = Beans.getIfAvailable(syncServiceProvider);
        if (sync == null) {
            return ResponseEntity.status(HttpStatus.CONFLICT).build();
        }
        sync.syncNow();
        return ResponseEntity.noContent().build();
    }
}
