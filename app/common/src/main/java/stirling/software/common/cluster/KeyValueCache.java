package stirling.software.common.cluster;

import java.time.Duration;
import java.util.Optional;

/**
 * Short-TTL namespaced key/value cache backed by the cluster backplane. No in-tree caller yet, so
 * {@code stirling:kv:} is empty in practice.
 */
public interface KeyValueCache {

    void put(String namespace, String key, String value, Duration ttl);

    Optional<String> get(String namespace, String key);

    /**
     * Atomically swaps the value if it is still {@code expected}. Null stands for no entry, on
     * either side; false when something else is stored. {@code ttl} is required.
     */
    boolean replace(String namespace, String key, String expected, String value, Duration ttl);

    void evict(String namespace, String key);

    void evictNamespace(String namespace);
}
