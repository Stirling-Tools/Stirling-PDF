package stirling.software.proprietary.security.service;

import java.time.Duration;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import jakarta.annotation.PostConstruct;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.SharedCounter;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.security.model.AttemptCounter;

@Service
@Slf4j
@RequiredArgsConstructor
public class LoginAttemptService {

    private static final String SHARED_PREFIX = "login:";

    private final ApplicationProperties applicationProperties;

    // Present only in a cluster; without it, and while Valkey is unreachable, counts are local.
    @Autowired(required = false)
    private SharedCounter sharedCounter;

    private int MAX_ATTEMPT;

    private long ATTEMPT_INCREMENT_TIME;

    private ConcurrentHashMap<String, AttemptCounter> attemptsCache;

    private boolean isBlockedEnabled = true;

    @PostConstruct
    public void init() {
        MAX_ATTEMPT = applicationProperties.getSecurity().getLoginAttemptCount();
        if (MAX_ATTEMPT == -1) {
            isBlockedEnabled = false;
            log.info("Login attempt tracking is disabled.");
        }
        ATTEMPT_INCREMENT_TIME =
                TimeUnit.MINUTES.toMillis(
                        applicationProperties.getSecurity().getLoginResetTimeMinutes());
        attemptsCache = new ConcurrentHashMap<>();
    }

    public void loginSucceeded(String key) {
        if (!isBlockedEnabled || key == null || key.trim().isEmpty()) {
            return;
        }
        String normalizedKey = key.toLowerCase(Locale.ROOT);
        attemptsCache.remove(normalizedKey);
        clearShared(normalizedKey);
    }

    public void loginFailed(String key) {
        if (!isBlockedEnabled || key == null || key.trim().isEmpty()) {
            return;
        }
        String normalizedKey = key.toLowerCase(Locale.ROOT);
        if (sharedCounter != null) {
            try {
                sharedCounter.addAndExtend(
                        SHARED_PREFIX + normalizedKey, Duration.ofMillis(ATTEMPT_INCREMENT_TIME));
                return;
            } catch (RuntimeException e) {
                logFallback(e);
            }
        }
        AttemptCounter attemptCounter = attemptsCache.get(normalizedKey);
        if (attemptCounter == null) {
            attemptCounter = new AttemptCounter();
            attemptsCache.put(normalizedKey, attemptCounter);
        } else {
            if (attemptCounter.shouldReset(ATTEMPT_INCREMENT_TIME)) {
                attemptCounter.reset();
            }
            attemptCounter.increment();
        }
    }

    public boolean isBlocked(String key) {
        if (!isBlockedEnabled || key == null || key.trim().isEmpty()) {
            return false;
        }
        String normalizedKey = key.toLowerCase(Locale.ROOT);
        Integer shared = sharedAttempts(normalizedKey);
        if (shared != null && shared >= MAX_ATTEMPT) {
            return true;
        }
        AttemptCounter attemptCounter = attemptsCache.get(normalizedKey);
        if (attemptCounter == null) {
            return false;
        }
        return attemptCounter.getAttemptCount() >= MAX_ATTEMPT;
    }

    public void resetAttempts(String key) {
        if (key == null || key.trim().isEmpty()) {
            return;
        }
        String normalizedKey = key.toLowerCase(Locale.ROOT);
        attemptsCache.remove(normalizedKey);
        clearShared(normalizedKey);
    }

    /** Null without a cluster. The first failure counts as 0, as in {@link AttemptCounter}. */
    private Integer sharedAttempts(String normalizedKey) {
        if (sharedCounter == null) {
            return null;
        }
        try {
            return (int) Math.max(0, sharedCounter.get(SHARED_PREFIX + normalizedKey) - 1);
        } catch (RuntimeException e) {
            logFallback(e);
            return null;
        }
    }

    private void clearShared(String normalizedKey) {
        if (sharedCounter != null) {
            try {
                sharedCounter.reset(SHARED_PREFIX + normalizedKey);
            } catch (RuntimeException e) {
                logFallback(e);
            }
        }
    }

    private static void logFallback(RuntimeException e) {
        log.warn("Shared login attempts unavailable, using this node's own: {}", e.getMessage());
    }

    public boolean isBlockingEnabled() {
        return isBlockedEnabled;
    }

    public List<String> getAllBlockedUsers() {
        if (!isBlockedEnabled) {
            return List.of();
        }
        List<String> blockedHere =
                attemptsCache.entrySet().stream()
                        .filter(entry -> entry.getValue().getAttemptCount() >= MAX_ATTEMPT)
                        .map(Map.Entry::getKey)
                        .toList();
        if (sharedCounter == null) {
            return blockedHere;
        }
        Set<String> blocked = new LinkedHashSet<>(blockedHere);
        try {
            sharedCounter
                    .withPrefix(SHARED_PREFIX)
                    .forEach(
                            (user, count) -> {
                                if (count - 1 >= MAX_ATTEMPT) {
                                    blocked.add(user);
                                }
                            });
        } catch (RuntimeException e) {
            logFallback(e);
        }
        return List.copyOf(blocked);
    }

    public int getRemainingAttempts(String key) {
        if (!isBlockedEnabled || key == null || key.trim().isEmpty()) {
            // Arbitrarily high number if tracking is disabled
            return Integer.MAX_VALUE;
        }
        String normalizedKey = key.toLowerCase(Locale.ROOT);
        Integer shared = sharedAttempts(normalizedKey);
        if (shared != null) {
            return MAX_ATTEMPT - shared;
        }
        AttemptCounter attemptCounter = attemptsCache.get(normalizedKey);
        if (attemptCounter == null) {
            return MAX_ATTEMPT;
        }
        return MAX_ATTEMPT - attemptCounter.getAttemptCount();
    }
}
