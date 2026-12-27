package stirling.software.saas.sso;

import java.time.Duration;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.RateLimitStore;

/**
 * Per-IP cap on the company-SSO endpoints a signed-out caller can reach ({@code /discover} and
 * {@code /start}): a brake on work-domain enumeration and SAML attempt flooding. Uses the shared
 * cluster-aware {@link RateLimitStore} so the limit holds across nodes.
 */
@Component
@Profile("saas")
@Slf4j
public class CompanySsoRateLimiter {

    // A generous window: real sign-in is a handful of calls, enumeration is many.
    private static final long PER_MINUTE = 20;

    private final ObjectProvider<RateLimitStore> rateLimits;

    public CompanySsoRateLimiter(ObjectProvider<RateLimitStore> rateLimits) {
        this.rateLimits = rateLimits;
    }

    /**
     * Throws {@link CompanySsoException} {@code TOO_MANY_REQUESTS} once the per-IP window is spent.
     */
    public void check() {
        RateLimitStore store = rateLimits.getIfAvailable();
        if (store == null) {
            return; // no backplane configured: fail open, as the other rate-limit callers do
        }
        boolean allowed;
        try {
            allowed =
                    store.tryConsume(
                                    "company-sso:anonymous:" + remoteAddress(),
                                    PER_MINUTE,
                                    Duration.ofMinutes(1))
                            .allowed();
        } catch (RuntimeException e) {
            // A backplane outage must not take sign-in down with it.
            log.warn(
                    "company-sso rate limit check failed, allowing the request: {}",
                    e.getMessage());
            return;
        }
        if (!allowed) {
            throw new CompanySsoException(
                    "TOO_MANY_REQUESTS", "Too many attempts. Wait a moment and try again.");
        }
    }

    // Signed-out callers are told apart by address so one of them can't use up everyone's quota.
    private static String remoteAddress() {
        return RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes a
                ? a.getRequest().getRemoteAddr()
                : "unknown";
    }
}
