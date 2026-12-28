package stirling.software.common.cluster;

import java.time.Duration;
import java.util.Map;
import java.util.Optional;

/**
 * Expiring counts that all nodes of a cluster add to. An empty answer means the caller must use its
 * own count, because there is no cluster or the backplane does not answer.
 */
public interface SharedCounter {

    /** Stands in when there is no cluster. */
    SharedCounter NONE = new SharedCounter() {};

    /** Adds one to a count that expires {@code window} after its first increment. */
    default Optional<Long> increment(String name, Duration window) {
        return Optional.empty();
    }

    /** Adds one to a count that expires {@code window} after its latest increment. */
    default Optional<Long> incrementAndExtend(String name, Duration window) {
        return Optional.empty();
    }

    default Optional<Long> get(String name) {
        return Optional.empty();
    }

    /** False when the count could not be cleared. */
    default boolean reset(String name) {
        return true;
    }

    /** All counts whose name starts with {@code prefix}, keyed by the rest of the name. */
    default Optional<Map<String, Long>> withPrefix(String prefix) {
        return Optional.empty();
    }
}
