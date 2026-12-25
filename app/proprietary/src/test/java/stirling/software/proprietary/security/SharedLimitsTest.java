package stirling.software.proprietary.security;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.HashMap;
import java.util.Map;
import java.util.stream.IntStream;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.util.ReflectionTestUtils;

import stirling.software.common.cluster.SharedCounter;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.security.filter.ParticipantRateLimitInterceptor;
import stirling.software.proprietary.security.service.LoginAttemptService;
import stirling.software.proprietary.security.service.RefreshRateLimitService;

/** Two service instances over one counter stand in for two nodes. */
class SharedLimitsTest {

    private final FakeCounter counter = new FakeCounter();
    private final ApplicationProperties properties = new ApplicationProperties();

    @BeforeEach
    void setUp() {
        properties.getSecurity().setLoginAttemptCount(3);
        properties.getSecurity().setLoginResetTimeMinutes(60);
    }

    @Test
    void failedLogins_addUpAcrossNodes_andMatchASingleNode() {
        LoginAttemptService a = login(counter);
        LoginAttemptService b = login(counter);
        LoginAttemptService single = login(null);

        for (int failure = 1; failure <= 5; failure++) {
            (failure % 2 == 0 ? a : b).loginFailed("Alice");
            single.loginFailed("Alice");
            assertThat(a.isBlocked("alice")).isEqualTo(single.isBlocked("alice"));
            assertThat(b.getRemainingAttempts("alice"))
                    .isEqualTo(single.getRemainingAttempts("alice"));
        }
        assertThat(a.getAllBlockedUsers()).containsExactly("alice");

        b.resetAttempts("alice");
        assertThat(a.isBlocked("alice")).isFalse();
    }

    @Test
    void failedLogins_withAnOverlongNameAreNotShared() {
        login(counter).loginFailed("a".repeat(256));
        assertThat(counter.withPrefix("")).isEmpty();
    }

    @Test
    void valkeyOutage_fallsBackToThisNodesOwnCount() {
        LoginAttemptService service = login(counter);
        counter.broken = true;
        for (int i = 0; i < 4; i++) {
            service.loginFailed("alice");
        }
        assertThat(service.isBlocked("alice")).isTrue();
        assertThat(service.getAllBlockedUsers()).containsExactly("alice");
    }

    @Test
    void valkeyOutage_keepsALockThisNodeAlreadySaw_andReportsAFailedUnlock() {
        LoginAttemptService service = login(counter);
        for (int i = 0; i < 4; i++) {
            service.loginFailed("alice");
        }
        counter.broken = true;
        assertThat(service.isBlocked("alice")).isTrue();
        assertThat(service.resetAttempts("alice")).isFalse();
    }

    @Test
    void unlockOnAnotherNode_isNotUndoneByALaterOutage() {
        LoginAttemptService a = login(counter);
        LoginAttemptService b = login(counter);
        for (int i = 0; i < 4; i++) {
            a.loginFailed("alice");
        }
        b.resetAttempts("alice");
        assertThat(a.isBlocked("alice")).isFalse();

        counter.broken = true;
        assertThat(a.isBlocked("alice")).isFalse();
    }

    @Test
    void failuresDuringARead_areKeptForALaterOutage() {
        FakeCounter racing = new FakeCounter();
        LoginAttemptService service = login(racing);
        service.loginFailed("alice");
        racing.counts.clear();
        racing.afterRead =
                () -> {
                    for (int i = 0; i < 4; i++) {
                        service.loginFailed("alice");
                    }
                };
        assertThat(service.isBlocked("alice")).isFalse();

        racing.broken = true;
        assertThat(service.isBlocked("alice")).isTrue();
    }

    @Test
    void failuresDuringARead_areKeptWhenTheyReachTheOldExpiredCount() {
        FakeCounter racing = new FakeCounter();
        LoginAttemptService service = login(racing);
        for (int i = 0; i < 4; i++) {
            service.loginFailed("alice");
        }
        Map<?, ?> attempts = (Map<?, ?>) ReflectionTestUtils.getField(service, "attemptsCache");
        ReflectionTestUtils.setField(attempts.get("alice"), "lastAttemptTime", 0L);
        racing.counts.clear();
        racing.afterRead =
                () -> {
                    for (int i = 0; i < 3; i++) {
                        service.loginFailed("alice");
                    }
                };
        assertThat(service.isBlocked("alice")).isFalse();

        racing.broken = true;
        assertThat(service.isBlocked("alice")).isTrue();
    }

    @Test
    void failuresAtTheSameMoment_areAllCounted() {
        LoginAttemptService service = login(null);
        int before = service.getRemainingAttempts("alice");
        IntStream.range(0, 10_000).parallel().forEach(i -> service.loginFailed("alice"));
        // The first failure counts as 0
        assertThat(service.getRemainingAttempts("alice")).isEqualTo(before - 9_999);
    }

    @Test
    void lockFromAnOutage_endsWhenTheClusterCountIsReadableAgain() {
        LoginAttemptService service = login(counter);
        counter.broken = true;
        for (int i = 0; i < 4; i++) {
            service.loginFailed("alice");
        }
        counter.broken = false;
        assertThat(service.isBlocked("alice")).isFalse();
        assertThat(service.getAllBlockedUsers()).isEmpty();
    }

    @Test
    void tokenRefreshes_addUpAcrossNodes() {
        RefreshRateLimitService a = with(new RefreshRateLimitService(properties), counter);
        RefreshRateLimitService b = with(new RefreshRateLimitService(properties), counter);

        assertThat(a.isRefreshAllowed("hash", 60_000)).isTrue();
        assertThat(b.isRefreshAllowed("hash", 60_000)).isTrue();
        assertThat(a.isRefreshAllowed("hash", 60_000)).isTrue();
        assertThat(b.isRefreshAllowed("hash", 60_000)).isFalse();
    }

    @Test
    void participantRequests_addUpAcrossNodes() throws Exception {
        ParticipantRateLimitInterceptor a = with(new ParticipantRateLimitInterceptor(), counter);
        ParticipantRateLimitInterceptor b = with(new ParticipantRateLimitInterceptor(), counter);
        for (int i = 0; i < 10; i++) {
            assertThat(allowed(a)).isTrue();
            assertThat(allowed(b)).isTrue();
        }
        assertThat(allowed(a)).isFalse();
    }

    private static boolean allowed(ParticipantRateLimitInterceptor node) throws Exception {
        return node.preHandle(new MockHttpServletRequest(), new MockHttpServletResponse(), null);
    }

    private LoginAttemptService login(SharedCounter shared) {
        LoginAttemptService service = with(new LoginAttemptService(properties), shared);
        service.init();
        return service;
    }

    private static <T> T with(T service, SharedCounter shared) {
        ReflectionTestUtils.setField(service, "sharedCounter", shared);
        return service;
    }

    private static final class FakeCounter implements SharedCounter {
        private final Map<String, Long> counts = new HashMap<>();
        private boolean broken;
        private Runnable afterRead = () -> {};

        private Map<String, Long> counts() {
            if (broken) {
                throw new IllegalStateException("unreachable");
            }
            return counts;
        }

        @Override
        public long add(String name, long delta, Duration window) {
            return counts().merge(name, delta, Long::sum);
        }

        @Override
        public long addAndExtend(String name, Duration window) {
            return add(name, 1, window);
        }

        @Override
        public long get(String name) {
            long count = counts().getOrDefault(name, 0L);
            afterRead.run();
            return count;
        }

        @Override
        public void reset(String name) {
            counts().remove(name);
        }

        @Override
        public Map<String, Long> withPrefix(String prefix) {
            Map<String, Long> found = new HashMap<>();
            counts().forEach((k, v) -> found.put(k.substring(prefix.length()), v));
            return found;
        }
    }
}
