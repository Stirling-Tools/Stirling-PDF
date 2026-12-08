package stirling.software.common.lifecycle;

/** Started after boot in ascending phase order and stopped on shutdown in reverse, as in Spring. */
public interface SmartLifecycle {

    int DEFAULT_PHASE = Integer.MAX_VALUE;

    void start();

    void stop();

    boolean isRunning();

    default int getPhase() {
        return DEFAULT_PHASE;
    }

    default boolean isAutoStartup() {
        return true;
    }
}
