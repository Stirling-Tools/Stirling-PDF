package stirling.software.proprietary.cluster.valkey;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import org.springframework.data.redis.core.Cursor;
import org.springframework.data.redis.core.ScanOptions;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Component;

import lombok.RequiredArgsConstructor;

import stirling.software.common.cluster.KeyValueCache;

@Component
@RequiredArgsConstructor
@ConditionalOnValkeyBackplane
public class ValkeyKeyValueCache implements KeyValueCache {

    private static final String PREFIX = "stirling:kv:";

    // A leading 0 or 1 says whether a value follows, so an empty value is not taken for none
    private static final RedisScript<Long> REPLACE_SCRIPT =
            new DefaultRedisScript<>(
                    "local stored = redis.call('get', KEYS[1])"
                            + " if (stored and '1' .. stored or '0') ~= ARGV[1] then return 0 end"
                            + " if ARGV[2] == '0' then redis.call('del', KEYS[1])"
                            + " else redis.call('set', KEYS[1], string.sub(ARGV[2], 2),"
                            + " 'PX', ARGV[3]) end"
                            + " return 1",
                    Long.class);

    private final StringRedisTemplate template;

    @Override
    public void put(String namespace, String key, String value, Duration ttl) {
        template.opsForValue().set(buildKey(namespace, key), value, ttl);
    }

    @Override
    public Optional<String> get(String namespace, String key) {
        return Optional.ofNullable(template.opsForValue().get(buildKey(namespace, key)));
    }

    @Override
    public boolean replace(
            String namespace, String key, String expected, String value, Duration ttl) {
        Long swapped =
                template.execute(
                        REPLACE_SCRIPT,
                        List.of(buildKey(namespace, key)),
                        marked(expected),
                        marked(value),
                        value == null ? "0" : Long.toString(ttl.toMillis()));
        return swapped != null && swapped == 1L;
    }

    private static String marked(String value) {
        return value == null ? "0" : "1" + value;
    }

    @Override
    public void evict(String namespace, String key) {
        template.delete(buildKey(namespace, key));
    }

    @Override
    public void evictNamespace(String namespace) {
        ScanOptions options =
                ScanOptions.scanOptions().match(PREFIX + namespace + ":*").count(256).build();
        List<String> keys = new ArrayList<>();
        try (Cursor<String> cursor = template.scan(options)) {
            while (cursor.hasNext()) {
                keys.add(cursor.next());
            }
        }
        // Batched UNLINK, 500 keys a call. On Cluster spring-data splits a cross-slot batch
        // into one command per key (fanned out per node), so expect n commands there, not n/500.
        for (int i = 0; i < keys.size(); i += 500) {
            template.unlink(keys.subList(i, Math.min(i + 500, keys.size())));
        }
    }

    private String buildKey(String namespace, String key) {
        return PREFIX + namespace + ":" + key;
    }
}
