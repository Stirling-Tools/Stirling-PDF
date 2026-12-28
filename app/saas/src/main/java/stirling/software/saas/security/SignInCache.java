package stirling.software.saas.security;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.KeyValueCache;
import stirling.software.proprietary.cluster.valkey.ConditionalOnValkeyBackplane;
import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.security.model.AuthenticationType;
import stirling.software.proprietary.security.model.Authority;
import stirling.software.proprietary.security.model.User;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

/**
 * Remembers a Supabase account for a minute, so page loads skip the database. A change voids the
 * copy, except one made in another region or outside the app. Holds no secrets: never save one.
 */
@Slf4j
@Component
@Profile("saas")
@ConditionalOnValkeyBackplane
@RequiredArgsConstructor
public class SignInCache {

    static final Duration TTL = Duration.ofSeconds(60);
    static final Duration MAX_WAIT = Duration.ofMillis(250);
    static final Duration PAUSE_AFTER_FAILURE = Duration.ofSeconds(10);
    // Copies read this close to a change may predate it, whatever the servers' clocks say
    static final Duration CLOCK_MARGIN = Duration.ofSeconds(1);
    private static final String COPIES = "sign-in";
    private static final String CHANGES = "sign-in-changed";
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private final KeyValueCache store;
    private final Executor executor = Executors.newVirtualThreadPerTaskExecutor();
    Duration maxWait = MAX_WAIT;
    Duration retryEvery = Duration.ofSeconds(1);
    private volatile long pausedUntil = System.nanoTime();

    record Role(Long id, String name) {}

    record Entry(
            long readAt,
            Long userId,
            String username,
            String email,
            Boolean enabled,
            boolean firstLogin,
            boolean setUp,
            boolean forcePasswordChange,
            String authenticationType,
            UUID supabaseId,
            Long teamId,
            String teamName,
            List<Role> roles) {}

    public Optional<User> get(UUID supabaseId) {
        return bounded(() -> store.get(COPIES, supabaseId.toString()).flatMap(this::readCurrent))
                .flatMap(found -> found);
    }

    /**
     * @param readAt when the caller started reading {@code user} from the database
     */
    public void put(User user, Instant readAt) {
        String json = MAPPER.writeValueAsString(toEntry(user, readAt));
        inBackground(() -> store.put(COPIES, user.getSupabaseId().toString(), json, TTL));
    }

    public void userChanged(long userId) {
        usersChanged(List.of(userId));
    }

    public void usersChanged(List<Long> userIds) {
        changed(userIds.stream().map(id -> "user:" + id).toList());
    }

    public void teamChanged(long teamId) {
        changed(List.of("team:" + teamId));
    }

    /** Voids every copy read before now. Waits, so the next page load already sees the change. */
    private void changed(List<String> what) {
        if (bounded(() -> recordChange(what)).isEmpty()) {
            executor.execute(() -> keepRecording(what));
        }
    }

    private boolean recordChange(List<String> what) {
        String now = Long.toString(System.currentTimeMillis());
        what.forEach(key -> store.put(CHANGES, key, now, TTL.multipliedBy(2)));
        return true;
    }

    /** Other servers may still reach Valkey, so keep trying until no older copy can be left. */
    private void keepRecording(List<String> what) {
        long giveUp = System.nanoTime() + TTL.toNanos();
        while (System.nanoTime() - giveUp < 0) {
            try {
                recordChange(what);
                return;
            } catch (RuntimeException e) {
                log.debug("Sign-in change not recorded yet: {}", e.getMessage());
            }
            try {
                Thread.sleep(retryEvery);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return;
            }
        }
    }

    private void inBackground(Runnable action) {
        if (System.nanoTime() - pausedUntil < 0) return;
        CompletableFuture.runAsync(action, executor)
                .exceptionally(
                        e -> {
                            pause(e);
                            return null;
                        });
    }

    /** Valkey being down or slow must cost a page load next to nothing. */
    private <T> Optional<T> bounded(Supplier<T> action) {
        if (System.nanoTime() - pausedUntil < 0) return Optional.empty();
        try {
            return Optional.ofNullable(
                    CompletableFuture.supplyAsync(action, executor)
                            .get(maxWait.toMillis(), TimeUnit.MILLISECONDS));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return Optional.empty();
        } catch (Exception e) {
            pause(e);
            return Optional.empty();
        }
    }

    private void pause(Throwable cause) {
        pausedUntil = System.nanoTime() + PAUSE_AFTER_FAILURE.toNanos();
        log.warn("Sign-in cache unavailable, using the database: {}", cause.toString());
    }

    static Entry toEntry(User user, Instant readAt) {
        Team team = user.getTeam();
        return new Entry(
                readAt.toEpochMilli(),
                user.getId(),
                user.getUsername(),
                user.getEmail(),
                user.getEnabled(),
                user.isFirstLogin(),
                user.hasCompletedInitialSetup(),
                user.isForcePasswordChange(),
                user.getAuthenticationType(),
                user.getSupabaseId(),
                team == null ? null : team.getId(),
                team == null ? null : team.getName(),
                user.getAuthorities().stream()
                        .map(a -> new Role(a.getId(), a.getAuthority()))
                        .toList());
    }

    private Optional<User> readCurrent(String json) {
        Entry entry;
        try {
            entry = MAPPER.readValue(json, Entry.class);
        } catch (JacksonException e) {
            log.warn("Ignoring an unreadable sign-in cache entry: {}", e.getMessage());
            return Optional.empty();
        }
        // By its own age, as a slow read may be stored after the record of a change has expired
        boolean current =
                entry.readAt() > Instant.now().minus(TTL).toEpochMilli()
                        && !changedSince(entry, "user:" + entry.userId())
                        && !changedSince(entry, "team:" + entry.teamId());
        return current ? Optional.of(toUser(entry)) : Optional.empty();
    }

    private boolean changedSince(Entry entry, String what) {
        return store.get(CHANGES, what)
                .filter(at -> entry.readAt() <= Long.parseLong(at) + CLOCK_MARGIN.toMillis())
                .isPresent();
    }

    /** Holds only what a request reads. Saving it would blank the rest, so reload by id first. */
    static User toUser(Entry entry) {
        User user = new User();
        user.setId(entry.userId());
        user.setUsername(entry.username());
        user.setEmail(entry.email());
        user.setEnabled(entry.enabled());
        user.setFirstLogin(entry.firstLogin());
        user.setHasCompletedInitialSetup(entry.setUp());
        user.setForcePasswordChange(entry.forcePasswordChange());
        if (entry.authenticationType() != null) {
            user.setAuthenticationType(
                    AuthenticationType.valueOf(
                            entry.authenticationType().toUpperCase(Locale.ROOT)));
        }
        user.setSupabaseId(entry.supabaseId());
        if (entry.teamId() != null) {
            Team team = new Team();
            team.setId(entry.teamId());
            team.setName(entry.teamName());
            user.setTeam(team);
        }
        for (Role role : entry.roles()) {
            new Authority(role.name(), user).setId(role.id());
        }
        return user;
    }
}
