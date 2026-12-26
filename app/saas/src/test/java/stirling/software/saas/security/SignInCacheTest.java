package stirling.software.saas.security;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.LongStream;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import stirling.software.common.cluster.KeyValueCache;
import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.security.model.AuthenticationType;
import stirling.software.proprietary.security.model.Authority;
import stirling.software.proprietary.security.model.User;

class SignInCacheTest {

    private final FakeStore store = new FakeStore();
    private final SignInCache cache = new SignInCache(store);
    private final User user = user();

    @BeforeEach
    void allowForABusyMachine() {
        cache.maxWait = Duration.ofSeconds(30);
    }

    @Test
    void remembersEverythingAPageLoadUsesAndNoSecrets() {
        remember(Instant.now());

        User copy = cache.get(user.getSupabaseId()).orElseThrow();

        assertThat(copy).isEqualTo(user);
        assertThat(copy.getUsername()).isEqualTo("alice@example.com");
        assertThat(copy.getEmail()).isEqualTo("alice@example.com");
        assertThat(copy.isEnabled()).isFalse();
        assertThat(copy.getAuthenticationType()).isEqualTo("oauth2");
        assertThat(copy.getRolesAsString()).isEqualTo("ROLE_USER");
        assertThat(copy.getTeam().getId()).isEqualTo(9L);
        assertThat(copy.getTeam().getName()).isEqualTo("My Team");
        assertThat(copy.getPassword()).isNull();
        assertThat(copy.getApiKey()).isNull();
        assertThat(store.values.toString()).doesNotContain("secret");
    }

    @Test
    void aChangeVoidsCopiesReadBeforeItEvenIfStoredAfterwards() {
        Instant before = Instant.now();
        remember(before);
        cache.userChanged(user.getId());
        assertThat(cache.get(user.getSupabaseId())).isEmpty();

        remember(before);
        assertThat(cache.get(user.getSupabaseId())).isEmpty();

        remember(Instant.now().plusSeconds(2));
        assertThat(cache.get(user.getSupabaseId())).isPresent();
    }

    @Test
    void aCopyFromAReadOverAMinuteAgoIsIgnored() {
        remember(Instant.now().minus(SignInCache.TTL));
        assertThat(cache.get(user.getSupabaseId())).isEmpty();
    }

    @Test
    void changingSomeoneElseKeepsTheCopy() {
        remember(Instant.now());
        cache.userChanged(user.getId() + 1);
        cache.teamChanged(user.getTeam().getId() + 1);
        assertThat(cache.get(user.getSupabaseId())).isPresent();
    }

    @Test
    void aTeamChangeVoidsItsMembersCopies() {
        remember(Instant.now());
        cache.teamChanged(user.getTeam().getId());
        assertThat(cache.get(user.getSupabaseId())).isEmpty();
    }

    @Test
    void anUnreadableCopyIsIgnored() {
        store.put("sign-in", user.getSupabaseId().toString(), "{oops", Duration.ZERO);
        assertThat(cache.get(user.getSupabaseId())).isEmpty();
    }

    @Test
    void aSlowStoreIsLeftAloneForAWhile() {
        cache.maxWait = SignInCache.MAX_WAIT;
        store.delayMs = 5_000;
        long start = System.nanoTime();

        for (int i = 0; i < 20; i++) assertThat(cache.get(user.getSupabaseId())).isEmpty();

        assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofSeconds(4));
        assertThat(store.calls).hasValue(1);
    }

    @Test
    void aChangeMadeWhileTheStoreIsDownIsRecordedOnceItIsBack() throws Exception {
        remember(Instant.now());
        cache.retryEvery = Duration.ofMillis(10);
        store.down = true;
        cache.userChanged(user.getId());
        assertThat(store.values).hasSize(1);

        store.down = false;
        long giveUp = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        while (store.values.size() == 1 && System.nanoTime() < giveUp) Thread.sleep(5);
        assertThat(new SignInCache(store).get(user.getSupabaseId())).isEmpty();
        assertThat(store.values).hasSize(2);
    }

    @Test
    void aWholeTeamIsForgottenWithinOneDeadline() throws Exception {
        cache.maxWait = SignInCache.MAX_WAIT;
        store.putDelayMs = 200;
        long start = System.nanoTime();
        cache.usersChanged(LongStream.range(0, 50).boxed().toList());
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofSeconds(5));

        store.putDelayMs = 0;
        long giveUp = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        while (store.values.size() < 50 && System.nanoTime() < giveUp) Thread.sleep(5);
        assertThat(store.values).hasSize(50);
    }

    private void remember(Instant readAt) {
        int before = store.puts.get();
        cache.put(user, readAt);
        while (store.puts.get() == before) Thread.onSpinWait();
    }

    private static User user() {
        User user = new User();
        user.setId(4L);
        user.setUsername("alice@example.com");
        user.setEmail("alice@example.com");
        user.setEnabled(false);
        user.setPassword("secret-hash");
        user.setApiKey("secret-key");
        user.setAuthenticationType(AuthenticationType.OAUTH2);
        user.setSupabaseId(UUID.randomUUID());
        new Authority("ROLE_USER", user).setId(5L);
        Team team = new Team();
        team.setId(9L);
        team.setName("My Team");
        user.setTeam(team);
        return user;
    }

    private static final class FakeStore implements KeyValueCache {
        final Map<String, String> values = new ConcurrentHashMap<>();
        final AtomicInteger calls = new AtomicInteger();
        final AtomicInteger puts = new AtomicInteger();
        volatile long delayMs;
        volatile long putDelayMs;
        volatile boolean down;

        private static void pause(long millis) {
            try {
                Thread.sleep(millis);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }

        @Override
        public void put(String namespace, String key, String value, Duration ttl) {
            if (down) throw new IllegalStateException("down");
            pause(putDelayMs);
            values.put(namespace + ":" + key, value);
            puts.incrementAndGet();
        }

        @Override
        public Optional<String> get(String namespace, String key) {
            calls.incrementAndGet();
            pause(delayMs);
            return Optional.ofNullable(values.get(namespace + ":" + key));
        }

        @Override
        public boolean replace(
                String namespace, String key, String expected, String value, Duration ttl) {
            throw new UnsupportedOperationException();
        }

        @Override
        public void evict(String namespace, String key) {
            values.remove(namespace + ":" + key);
        }

        @Override
        public void evictNamespace(String namespace) {
            values.clear();
        }
    }
}
