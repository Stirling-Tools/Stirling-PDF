package stirling.software.proprietary.cluster.valkey;

import java.time.Duration;
import java.util.List;
import java.util.Optional;

import io.lettuce.core.SetArgs;

import lombok.RequiredArgsConstructor;

import stirling.software.common.cluster.KeyValueCache;

@RequiredArgsConstructor
public class ValkeyKeyValueCache implements KeyValueCache {

    private static final String PREFIX = "stirling:kv:";

    private final ValkeyTemplate template;

    @Override
    public void put(String namespace, String key, String value, Duration ttl) {
        String k = buildKey(namespace, key);
        template.execute(c -> c.set(k, value, SetArgs.Builder.px(ttl.toMillis())));
    }

    @Override
    public Optional<String> get(String namespace, String key) {
        String k = buildKey(namespace, key);
        return Optional.ofNullable(template.execute(c -> c.get(k)));
    }

    @Override
    public void evict(String namespace, String key) {
        String k = buildKey(namespace, key);
        template.execute(c -> c.del(k));
    }

    @Override
    public void evictNamespace(String namespace) {
        List<String> keys = template.scanKeys(PREFIX + namespace + ":*", 256);
        // Batched UNLINK, 500 keys a call. On Cluster Lettuce splits a cross-slot batch per
        // slot (fanned out per node), so expect more commands there than n/500.
        for (int i = 0; i < keys.size(); i += 500) {
            String[] batch = keys.subList(i, Math.min(i + 500, keys.size())).toArray(String[]::new);
            template.execute(c -> c.unlink(batch));
        }
    }

    private String buildKey(String namespace, String key) {
        return PREFIX + namespace + ":" + key;
    }
}
