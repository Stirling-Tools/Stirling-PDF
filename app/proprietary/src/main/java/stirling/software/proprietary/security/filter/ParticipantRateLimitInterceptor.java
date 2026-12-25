package stirling.software.proprietary.security.filter;

import java.time.Duration;
import java.util.concurrent.ConcurrentHashMap;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.SharedCounter;

/** Per-IP rate limiter for the unauthenticated participant token endpoints. */
@Slf4j
@Component
public class ParticipantRateLimitInterceptor implements HandlerInterceptor {

    private static final int MAX_REQUESTS_PER_MINUTE = 20;
    private static final long WINDOW_MS = 60_000L;

    // Present only in a cluster; without it, and while Valkey is unreachable, counts are local.
    @Autowired(required = false)
    private SharedCounter sharedCounter;

    // value: [requestCount, windowStartMs]
    private final ConcurrentHashMap<String, long[]> requestCounts = new ConcurrentHashMap<>();

    @Override
    public boolean preHandle(
            HttpServletRequest request, HttpServletResponse response, Object handler)
            throws Exception {

        String ip = getClientIp(request);
        if (countRequest(ip) > MAX_REQUESTS_PER_MINUTE) {
            log.warn(
                    "Rate limit exceeded for IP {} on participant endpoint {}",
                    ip,
                    request.getRequestURI());
            response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
            response.setHeader("Retry-After", "60");
            response.setContentType("application/json");
            response.getWriter()
                    .write("{\"error\":\"Rate limit exceeded. Try again in 60 seconds.\"}");
            return false;
        }
        return true;
    }

    private long countRequest(String ip) {
        if (sharedCounter != null) {
            try {
                return sharedCounter.add("participant:" + ip, 1, Duration.ofMillis(WINDOW_MS));
            } catch (RuntimeException e) {
                log.debug("Shared participant limit unavailable, using local: {}", e.getMessage());
            }
        }
        long now = System.currentTimeMillis();
        long[] entry =
                requestCounts.compute(
                        ip,
                        (key, existing) -> {
                            if (existing == null || now - existing[1] >= WINDOW_MS) {
                                return new long[] {1, now};
                            }
                            existing[0]++;
                            return existing;
                        });
        return entry[0];
    }

    private String getClientIp(HttpServletRequest request) {
        // Do not trust X-Forwarded-For: it is user-controlled and trivially spoofed,
        // which would allow an attacker to bypass this rate limiter by rotating fake IPs.
        // Operators who deploy behind a trusted reverse proxy should configure Spring's
        // RemoteIpFilter / ForwardedHeaderFilter at the framework level instead.
        return request.getRemoteAddr();
    }

    @Scheduled(fixedDelay = 300_000)
    public void cleanupExpiredWindows() {
        long cutoff = System.currentTimeMillis() - WINDOW_MS;
        requestCounts.entrySet().removeIf(e -> e.getValue()[1] < cutoff);
    }
}
