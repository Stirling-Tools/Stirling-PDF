package stirling.software.proprietary.security.service;

import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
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

    @Autowired(required = false)
    private SharedCounter sharedCounter = SharedCounter.NONE;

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
        sharedCounter.reset(SHARED_PREFIX + normalizedKey);
    }

    public void loginFailed(String key) {
        if (!isBlockedEnabled || key == null || key.trim().isEmpty()) {
            return;
        }
        String normalizedKey = key.toLowerCase(Locale.ROOT);
        sharedCounter.incrementAndExtend(
                SHARED_PREFIX + normalizedKey, Duration.ofMillis(ATTEMPT_INCREMENT_TIME));
        // Always counted here too, so a lock survives when Valkey stops answering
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
        Optional<Long> shared = sharedCounter.get(SHARED_PREFIX + normalizedKey);
        if (shared.isPresent()) {
            return isLocked(shared.get());
        }
        AttemptCounter attemptCounter = attemptsCache.get(normalizedKey);
        if (attemptCounter == null) {
            return false;
        }
        return attemptCounter.getAttemptCount() >= MAX_ATTEMPT;
    }

    /** The first failure is free, as in {@link AttemptCounter}. */
    private boolean isLocked(long sharedFailures) {
        return sharedFailures > MAX_ATTEMPT;
    }

    /** False when the cluster's count could not be cleared, so the user may still be locked. */
    public boolean resetAttempts(String key) {
        if (key == null || key.trim().isEmpty()) {
            return true;
        }
        String normalizedKey = key.toLowerCase(Locale.ROOT);
        attemptsCache.remove(normalizedKey);
        return sharedCounter.reset(SHARED_PREFIX + normalizedKey);
    }

    public boolean isBlockingEnabled() {
        return isBlockedEnabled;
    }

    public List<String> getAllBlockedUsers() {
        if (!isBlockedEnabled) {
            return List.of();
        }
        Optional<Map<String, Long>> shared = sharedCounter.withPrefix(SHARED_PREFIX);
        if (shared.isPresent()) {
            return shared.get().entrySet().stream()
                    .filter(entry -> isLocked(entry.getValue()))
                    .map(Map.Entry::getKey)
                    .toList();
        }
        return attemptsCache.entrySet().stream()
                .filter(entry -> entry.getValue().getAttemptCount() >= MAX_ATTEMPT)
                .map(Map.Entry::getKey)
                .toList();
    }

    public int getRemainingAttempts(String key) {
        if (!isBlockedEnabled || key == null || key.trim().isEmpty()) {
            // Arbitrarily high number if tracking is disabled
            return Integer.MAX_VALUE;
        }
        String normalizedKey = key.toLowerCase(Locale.ROOT);
        Optional<Long> shared = sharedCounter.get(SHARED_PREFIX + normalizedKey);
        if (shared.isPresent()) {
            return MAX_ATTEMPT - (int) Math.max(0, shared.get() - 1);
        }
        AttemptCounter attemptCounter = attemptsCache.get(normalizedKey);
        if (attemptCounter == null) {
            return MAX_ATTEMPT;
        }
        return MAX_ATTEMPT - attemptCounter.getAttemptCount();
    }
}
