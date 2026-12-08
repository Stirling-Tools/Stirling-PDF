package stirling.software.proprietary.cluster.valkey;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/** Lua script with its precomputed SHA1, so calls go out as EVALSHA and fall back to EVAL. */
public record ValkeyScript(String lua, String sha1) {

    public static ValkeyScript of(String lua) {
        try {
            byte[] digest =
                    MessageDigest.getInstance("SHA-1").digest(lua.getBytes(StandardCharsets.UTF_8));
            return new ValkeyScript(lua, HexFormat.of().formatHex(digest));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-1 unavailable", e);
        }
    }
}
