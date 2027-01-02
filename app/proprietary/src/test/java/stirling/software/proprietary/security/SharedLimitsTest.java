package stirling.software.proprietary.security;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;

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
    void failedLoginsAddUpAcrossNodesAsOnASingleServer() {
        LoginAttemptService a = login(counter);
        LoginAttemptService b = login(counter);
        LoginAttemptService single = login(SharedCounter.NONE);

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
    void aLockSurvivesAValkeyOutage() {
        LoginAttemptService service = login(counter);
        for (int i = 0; i < 4; i++) {
            service.loginFailed("alice");
        }
        counter.reachable = false;

        assertThat(service.isBlocked("alice")).isTrue();
        assertThat(service.getAllBlockedUsers()).containsExactly("alice");
        assertThat(service.resetAttempts("alice")).isFalse();
    }

    @Test
    void tokenRefreshesAddUpAcrossNodes() {
        RefreshRateLimitService a = with(new RefreshRateLimitService(properties), counter);
        RefreshRateLimitService b = with(new RefreshRateLimitService(properties), counter);

        assertThat(a.isRefreshAllowed("hash", 60_000)).isTrue();
        assertThat(b.isRefreshAllowed("hash", 60_000)).isTrue();
        assertThat(a.isRefreshAllowed("hash", 60_000)).isTrue();
        assertThat(b.isRefreshAllowed("hash", 60_000)).isFalse();
    }

    @Test
    void participantRequestsAddUpAcrossNodes() throws Exception {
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
        private boolean reachable = true;

        @Override
        public Optional<Long> increment(String name, Duration window) {
            counts.merge(name, 1L, Long::sum);
            return get(name);
        }

        @Override
        public Optional<Long> incrementAndExtend(String name, Duration window) {
            return increment(name, window);
        }

        @Override
        public Optional<Long> get(String name) {
            return reachable ? Optional.of(counts.getOrDefault(name, 0L)) : Optional.empty();
        }

        @Override
        public boolean reset(String name) {
            counts.remove(name);
            return reachable;
        }

        @Override
        public Optional<Map<String, Long>> withPrefix(String prefix) {
            Map<String, Long> found = new HashMap<>();
            counts.forEach((name, count) -> found.put(name.substring(prefix.length()), count));
            return reachable ? Optional.of(found) : Optional.empty();
        }
    }
}
