package stirling.software.proprietary.cluster.valkey;

import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

import org.springframework.data.redis.core.Cursor;
import org.springframework.data.redis.core.ScanOptions;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Component;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.SharedCounter;

@Component
@RequiredArgsConstructor
@Slf4j
@ConditionalOnValkeyBackplane
public class ValkeySharedCounter implements SharedCounter {

    private static final String PREFIX = "stirling:count:";

    // One script, so a counter can never exist without an expiry.
    private static final RedisScript<Long> ADD =
            new DefaultRedisScript<>(
                    "local n = redis.call('INCRBY', KEYS[1], ARGV[1]);"
                            + " if ARGV[3] == '1' or redis.call('PTTL', KEYS[1]) < 0 then"
                            + " redis.call('PEXPIRE', KEYS[1], ARGV[2]) end;"
                            + " return n",
                    Long.class);

    static final Duration PAUSE_AFTER_FAILURE = Duration.ofSeconds(5);

    private final StringRedisTemplate template;
    private volatile long pausedUntil = System.nanoTime();

    /** Every signed-in request asks here, so while Valkey is down most must fail without a wait. */
    private <T> T guarded(Supplier<T> action) {
        if (System.nanoTime() - pausedUntil < 0) {
            throw new IllegalStateException("Valkey did not answer a moment ago");
        }
        try {
            return action.get();
        } catch (RuntimeException e) {
            pausedUntil = System.nanoTime() + PAUSE_AFTER_FAILURE.toNanos();
            log.warn("Shared counts unavailable, using this node's own: {}", e.getMessage());
            throw e;
        }
    }

    @Override
    public long add(String name, long delta, Duration window) {
        return add(name, delta, window, false);
    }

    @Override
    public long addAndExtend(String name, Duration window) {
        return add(name, 1, window, true);
    }

    private long add(String name, long delta, Duration window, boolean extend) {
        return guarded(
                () ->
                        template.execute(
                                ADD,
                                List.of(PREFIX + name),
                                Long.toString(delta),
                                Long.toString(Math.max(1, window.toMillis())),
                                extend ? "1" : "0"));
    }

    @Override
    public long get(String name) {
        String value = guarded(() -> template.opsForValue().get(PREFIX + name));
        return value == null ? 0 : Long.parseLong(value);
    }

    @Override
    public void reset(String name) {
        guarded(() -> template.delete(PREFIX + name));
    }

    @Override
    public Map<String, Long> withPrefix(String prefix) {
        String start = PREFIX + prefix;
        ScanOptions options = ScanOptions.scanOptions().match(start + "*").count(256).build();
        Map<String, Long> counts = new HashMap<>();
        try (Cursor<String> cursor = template.scan(options)) {
            while (cursor.hasNext()) {
                String key = cursor.next();
                String value = template.opsForValue().get(key);
                if (value != null) {
                    counts.put(key.substring(start.length()), Long.parseLong(value));
                }
            }
        }
        return counts;
    }
}
