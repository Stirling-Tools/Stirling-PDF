package stirling.software.common.cluster;

import java.time.Duration;
import java.util.Map;

/**
 * Expiring counters every node sees. The bean exists only with a distributed backplane, so a single
 * node keeps counting in memory.
 */
public interface SharedCounter {

    /** Adds to a counter whose window starts at the first add; returns the new count. */
    long add(String name, long delta, Duration window);

    /** Adds one and restarts the window. */
    long addAndExtend(String name, Duration window);

    long get(String name);

    void reset(String name);

    /** Every live counter whose name starts with {@code prefix}, keyed by the rest of its name. */
    Map<String, Long> withPrefix(String prefix);
}
