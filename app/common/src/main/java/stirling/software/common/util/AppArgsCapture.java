package stirling.software.common.util;

import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import jakarta.enterprise.context.ApplicationScoped;

import lombok.extern.slf4j.Slf4j;

/**
 * Captures application command-line arguments at startup so they can be reused for restart
 * operations. This allows the application to restart with the same configuration.
 */
@Slf4j
@ApplicationScoped
public class AppArgsCapture {

    public static final AtomicReference<List<String>> APP_ARGS = new AtomicReference<>(List.of());

    /** Called from the application main method with the raw command-line arguments. */
    public void run(String... args) {
        APP_ARGS.set(List.of(args));
        log.debug("Captured {} application arguments for restart capability", args.length);
    }
}
