package stirling.software.proprietary.cluster.valkey;

import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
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

@Slf4j
@Component
@RequiredArgsConstructor
@ConditionalOnValkeyBackplane
public class ValkeySharedCounter implements SharedCounter {

    private static final String PREFIX = "stirling:count:";
    private static final Duration PAUSE_AFTER_FAILURE = Duration.ofSeconds(5);
    // Names can come from callers who are not signed in, so their size is limited.
    private static final int MAX_NAME_LENGTH = 300;

    // One script, so a count can never exist without an expiry.
    private static final RedisScript<Long> INCREMENT =
            new DefaultRedisScript<>(
                    "local n = redis.call('INCR', KEYS[1]);"
                            + " if n == 1 or ARGV[2] == 'true' then"
                            + " redis.call('PEXPIRE', KEYS[1], ARGV[1]) end;"
                            + " return n",
                    Long.class);

    private final StringRedisTemplate template;
    private volatile long nextTryNanos = System.nanoTime();

    @Override
    public Optional<Long> increment(String name, Duration window) {
        return increment(name, window, false);
    }

    @Override
    public Optional<Long> incrementAndExtend(String name, Duration window) {
        return increment(name, window, true);
    }

    private Optional<Long> increment(String name, Duration window, boolean extend) {
        if (name.length() > MAX_NAME_LENGTH) {
            return Optional.empty();
        }
        String millis = Long.toString(window.toMillis());
        return ask(
                () ->
                        template.execute(
                                INCREMENT,
                                List.of(PREFIX + name),
                                millis,
                                Boolean.toString(extend)));
    }

    @Override
    public Optional<Long> get(String name) {
        if (name.length() > MAX_NAME_LENGTH) {
            return Optional.empty();
        }
        return ask(
                () -> {
                    String count = template.opsForValue().get(PREFIX + name);
                    return count == null ? 0L : Long.parseLong(count);
                });
    }

    @Override
    public boolean reset(String name) {
        return ask(() -> template.delete(PREFIX + name)).isPresent();
    }

    @Override
    public Optional<Map<String, Long>> withPrefix(String prefix) {
        return ask(() -> scan(PREFIX + prefix));
    }

    private Map<String, Long> scan(String keyPrefix) {
        ScanOptions options = ScanOptions.scanOptions().match(keyPrefix + "*").count(256).build();
        Map<String, Long> counts = new HashMap<>();
        try (Cursor<String> keys = template.scan(options)) {
            while (keys.hasNext()) {
                String key = keys.next();
                String count = template.opsForValue().get(key);
                if (count != null) {
                    counts.put(key.substring(keyPrefix.length()), Long.valueOf(count));
                }
            }
        }
        return counts;
    }

    /**
     * Signed-in requests ask here too, so after a failure they stop waiting on Valkey for a while.
     */
    private <T> Optional<T> ask(Supplier<T> question) {
        if (System.nanoTime() - nextTryNanos < 0) {
            return Optional.empty();
        }
        try {
            return Optional.of(question.get());
        } catch (RuntimeException e) {
            nextTryNanos = System.nanoTime() + PAUSE_AFTER_FAILURE.toNanos();
            log.warn("Shared counts unavailable, using this node's own: {}", e.getMessage());
            return Optional.empty();
        }
    }
}
