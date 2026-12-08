package stirling.software.common.web;

import java.util.List;
import java.util.Map;

/** A map holding several values per key. */
public interface MultiValueMap<K, V> extends Map<K, List<V>> {

    V getFirst(K key);

    void add(K key, V value);

    void addAll(K key, List<? extends V> values);

    void set(K key, V value);

    default void setAll(Map<K, V> values) {
        values.forEach(this::set);
    }

    default void addAll(MultiValueMap<K, V> values) {
        values.forEach(this::addAll);
    }

    default Map<K, V> toSingleValueMap() {
        Map<K, V> out = new java.util.LinkedHashMap<>();
        forEach((k, v) -> out.put(k, v == null || v.isEmpty() ? null : v.get(0)));
        return out;
    }
}
