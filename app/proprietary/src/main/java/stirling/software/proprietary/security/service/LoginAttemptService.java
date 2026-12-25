package stirling.software.proprietary.security.service;

import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.Map;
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
    private static final int MAX_SHARED_NAME = 255;

    private final ApplicationProperties applicationProperties;

    // Present only in a cluster. This node also keeps its own counts, used while Valkey is down.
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
        // No account has a name this long, and anyone can send one
        if (sharedCounter != null && normalizedKey.length() <= MAX_SHARED_NAME) {
            try {
                sharedCounter.addAndExtend(
                        SHARED_PREFIX + normalizedKey, Duration.ofMillis(ATTEMPT_INCREMENT_TIME));
            } catch (RuntimeException e) {
                logFallback(e);
            }
        }
        // One step per name, so clearing an old count cannot lose a failure being added
        attemptsCache.compute(
                normalizedKey,
                (k, counter) -> {
                    if (counter == null) {
                        return new AttemptCounter();
                    }
                    if (counter.shouldReset(ATTEMPT_INCREMENT_TIME)) {
                        // A new object, so a shared read in progress can tell it from the old one
                        counter = new AttemptCounter();
                    }
                    counter.increment();
                    return counter;
                });
    }

    public boolean isBlocked(String key) {
        if (!isBlockedEnabled || key == null || key.trim().isEmpty()) {
            return false;
        }
        String normalizedKey = key.toLowerCase(Locale.ROOT);
        Integer shared = sharedAttempts(normalizedKey);
        if (shared != null) {
            return shared >= MAX_ATTEMPT;
        }
        AttemptCounter attemptCounter = attemptsCache.get(normalizedKey);
        if (attemptCounter == null || isStale(attemptCounter)) {
            return false;
        }
        return attemptCounter.getAttemptCount() >= MAX_ATTEMPT;
    }

    // In a cluster the shared count expires on time, so this node's copy must too.
    private boolean isStale(AttemptCounter counter) {
        return sharedCounter != null && counter.shouldReset(ATTEMPT_INCREMENT_TIME);
    }

    /** False when the cluster's count could not be cleared, so the user may still be locked. */
    public boolean resetAttempts(String key) {
        if (key == null || key.trim().isEmpty()) {
            return true;
        }
        String normalizedKey = key.toLowerCase(Locale.ROOT);
        attemptsCache.remove(normalizedKey);
        return clearShared(normalizedKey);
    }

    /** Null without a cluster. The first failure counts as 0, as in {@link AttemptCounter}. */
    private Integer sharedAttempts(String normalizedKey) {
        if (sharedCounter == null) {
            return null;
        }
        AttemptCounter own = attemptsCache.get(normalizedKey);
        int ownBefore = own == null ? 0 : own.getAttemptCount();
        try {
            long failures = sharedCounter.get(SHARED_PREFIX + normalizedKey);
            if (failures == 0) {
                // Unlocked by another node or expired, so a later outage must not bring it back.
                // Failures recorded since the read stay.
                attemptsCache.computeIfPresent(
                        normalizedKey,
                        (k, now) -> now == own && now.getAttemptCount() == ownBefore ? null : now);
            }
            return (int) Math.max(0, failures - 1);
        } catch (RuntimeException e) {
            logFallback(e);
            return null;
        }
    }

    private boolean clearShared(String normalizedKey) {
        if (sharedCounter != null) {
            try {
                sharedCounter.reset(SHARED_PREFIX + normalizedKey);
            } catch (RuntimeException e) {
                logFallback(e);
                return false;
            }
        }
        return true;
    }

    private static void logFallback(RuntimeException e) {
        log.debug("Shared login attempts unavailable, using this node's own: {}", e.getMessage());
    }

    public boolean isBlockingEnabled() {
        return isBlockedEnabled;
    }

    public List<String> getAllBlockedUsers() {
        if (!isBlockedEnabled) {
            return List.of();
        }
        if (sharedCounter != null) {
            try {
                return sharedCounter.withPrefix(SHARED_PREFIX).entrySet().stream()
                        .filter(entry -> entry.getValue() - 1 >= MAX_ATTEMPT)
                        .map(Map.Entry::getKey)
                        .toList();
            } catch (RuntimeException e) {
                logFallback(e);
            }
        }
        return attemptsCache.entrySet().stream()
                .filter(entry -> entry.getValue().getAttemptCount() >= MAX_ATTEMPT)
                .filter(entry -> !isStale(entry.getValue()))
                .map(Map.Entry::getKey)
                .toList();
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
        if (attemptCounter == null || isStale(attemptCounter)) {
            return MAX_ATTEMPT;
        }
        return MAX_ATTEMPT - attemptCounter.getAttemptCount();
    }
}
