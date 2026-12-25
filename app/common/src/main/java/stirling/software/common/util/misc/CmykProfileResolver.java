package stirling.software.common.util.misc;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import lombok.extern.slf4j.Slf4j;

/**
 * Resolves an operator-supplied CMYK ICC profile for PDF/X output intents.
 *
 * <p>{@code -Dstirling.cmyk.icc=/path/profile.icc} or {@code STIRLING_CMYK_ICC_PROFILE} selects a
 * print profile. When neither is set, PDF/X uses JPDFium's bundled compact generic profile;
 * conversion never invokes Ghostscript.
 */
@Slf4j
public final class CmykProfileResolver {

    private static final String PROPERTY = "stirling.cmyk.icc";
    private static final String ENVIRONMENT = "STIRLING_CMYK_ICC_PROFILE";

    private static volatile boolean resolved;
    private static volatile byte[] profile;
    private static volatile String source;

    private CmykProfileResolver() {}

    /** Returns a copy of the resolved profile, or {@code null} when none is configured. */
    public static byte[] profile() {
        ensureResolved();
        byte[] value = profile;
        return value == null ? null : value.clone();
    }

    /** Human-readable origin of the resolved profile, or {@code null}. */
    public static String source() {
        ensureResolved();
        return source;
    }

    private static synchronized void ensureResolved() {
        if (resolved) return;
        resolved = true;

        String explicit = System.getProperty(PROPERTY);
        if (explicit == null || explicit.isBlank()) {
            explicit = System.getenv(ENVIRONMENT);
        }
        if (explicit == null || explicit.isBlank()) {
            return;
        }
        byte[] loaded = read(Path.of(explicit.trim()));
        if (loaded == null) {
            log.warn("Configured CMYK ICC profile is not readable: {}", explicit);
            return;
        }
        profile = loaded;
        source = explicit.trim();
        log.info("Using CMYK ICC profile from {}", source);
    }

    private static byte[] read(Path path) {
        try {
            if (Files.isRegularFile(path) && Files.size(path) > 0) {
                return Files.readAllBytes(path);
            }
        } catch (IOException e) {
            log.debug("Could not read CMYK ICC profile {}", path, e);
        }
        return null;
    }
}
