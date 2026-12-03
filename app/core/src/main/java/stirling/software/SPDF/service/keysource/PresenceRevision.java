package stirling.software.SPDF.service.keysource;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Collection;
import java.util.HexFormat;
import java.util.TreeSet;

/**
 * Folds presence facts into one opaque revision. Facts are plain strings such as {@code
 * reader:<name>:card} or {@code store:<sha1>}; order does not matter and duplicates count once, so
 * two polls that see the same devices agree whatever order the platform listed them in.
 */
public final class PresenceRevision {

    private PresenceRevision() {}

    public static String of(Collection<String> facts) {
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is required of every JDK", e);
        }
        for (String fact : new TreeSet<>(facts)) {
            digest.update(fact.getBytes(StandardCharsets.UTF_8));
            // A separator no fact contains keeps {"ab","c"} apart from {"a","bc"}.
            digest.update((byte) 0);
        }
        return HexFormat.of().formatHex(digest.digest(), 0, 16);
    }
}
