package stirling.software.common.service;

import java.util.HashMap;
import java.util.Map;

import org.springframework.stereotype.Service;

import jakarta.annotation.PreDestroy;

/**
 * Telemetry sink compiled in place of the PostHog-backed service when the build omits the PostHog
 * SDK ({@code -PomitPosthog=true}). Call sites stay wired but nothing is collected or sent.
 */
@Service
public class PostHogService {

    public void captureEvent(String eventName, Map<String, Object> properties) {}

    public Map<String, Object> captureServerMetrics() {
        return new HashMap<>();
    }

    public Map<String, Object> captureApplicationProperties() {
        return new HashMap<>();
    }

    @PreDestroy
    public void shutdown() {}
}
