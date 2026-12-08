package stirling.software.common.web;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;

/** Insertion-ordered {@link MultiValueMap}. */
public class LinkedMultiValueMap<K, V> extends LinkedHashMap<K, List<V>>
        implements MultiValueMap<K, V> {

    public LinkedMultiValueMap() {}

    public LinkedMultiValueMap(java.util.Map<K, List<V>> other) {
        other.forEach((k, v) -> put(k, new ArrayList<>(v)));
    }

    @Override
    public V getFirst(K key) {
        List<V> values = get(key);
        return values == null || values.isEmpty() ? null : values.get(0);
    }

    @Override
    public void add(K key, V value) {
        computeIfAbsent(key, k -> new ArrayList<>(1)).add(value);
    }

    @Override
    public void addAll(K key, List<? extends V> values) {
        computeIfAbsent(key, k -> new ArrayList<>(values.size())).addAll(values);
    }

    @Override
    public void set(K key, V value) {
        List<V> values = new ArrayList<>(1);
        values.add(value);
        put(key, values);
    }
}
