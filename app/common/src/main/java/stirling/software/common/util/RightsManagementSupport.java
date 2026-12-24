package stirling.software.common.util;

import java.io.IOException;
import java.lang.ProcessBuilder.Redirect;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;

/** Whether this install can run Purview protection. Ask only when an admin has turned it on. */
public final class RightsManagementSupport {

    static final Duration TIMEOUT = Duration.ofSeconds(20);

    private static final Map<String, Optional<String>> CHECKED = new ConcurrentHashMap<>();

    private RightsManagementSupport() {}

    /** Why protection cannot run here, or empty when it can. Each helper is started only once. */
    public static Optional<String> problem(Environment environment, String helperPath) {
        if (environment.acceptsProfiles(Profiles.of("saas"))) {
            return Optional.of("it is not supported in SaaS");
        }
        String path = helperPath == null ? "" : helperPath.trim();
        return CHECKED.computeIfAbsent(path, checked -> check(checked, TIMEOUT));
    }

    static Optional<String> check(String helperPath, Duration timeout) {
        Path helper;
        try {
            helper = Path.of(helperPath);
        } catch (InvalidPathException e) {
            return Optional.of("the helper path is not valid");
        }
        if (helperPath.isEmpty() || !Files.isRegularFile(helper)) {
            return Optional.of("Microsoft's helper is not installed at '" + helperPath + "'");
        }
        if (!Files.isExecutable(helper)) {
            return Optional.of("Microsoft's helper at '" + helperPath + "' is not executable");
        }
        Process process = null;
        try {
            process =
                    new ProcessBuilder(helperPath, "version")
                            .redirectErrorStream(true)
                            .redirectOutput(Redirect.DISCARD)
                            .start();
            if (!process.waitFor(timeout.toMillis(), TimeUnit.MILLISECONDS)) {
                return Optional.of("Microsoft's helper did not respond");
            }
            return process.exitValue() == 0
                    ? Optional.empty()
                    : Optional.of(
                            "Microsoft's helper failed to start (exit code "
                                    + process.exitValue()
                                    + ")");
        } catch (IOException e) {
            return Optional.of("Microsoft's helper could not be started: " + e.getMessage());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return Optional.of("the check of Microsoft's helper was interrupted");
        } finally {
            if (process != null) {
                process.destroyForcibly();
            }
        }
    }
}
