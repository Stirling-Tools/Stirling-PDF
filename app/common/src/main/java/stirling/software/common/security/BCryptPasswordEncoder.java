package stirling.software.common.security;

import java.security.SecureRandom;

import org.wildfly.security.password.PasswordFactory;
import org.wildfly.security.password.WildFlyElytronPasswordProvider;
import org.wildfly.security.password.interfaces.BCryptPassword;
import org.wildfly.security.password.util.ModularCrypt;

import io.quarkus.elytron.security.common.BcryptUtil;

/** BCrypt in the {@code $2a$<cost>$} modular-crypt form existing user hashes already use. */
public class BCryptPasswordEncoder implements PasswordEncoder {

    private static final WildFlyElytronPasswordProvider PROVIDER =
            new WildFlyElytronPasswordProvider();

    private final int strength;

    public BCryptPasswordEncoder() {
        this(10);
    }

    public BCryptPasswordEncoder(int strength) {
        this.strength = strength;
    }

    public BCryptPasswordEncoder(int strength, SecureRandom random) {
        this(strength);
    }

    @Override
    public String encode(CharSequence rawPassword) {
        if (rawPassword == null) {
            throw new IllegalArgumentException("rawPassword cannot be null");
        }
        // Same limit Spring Security 7 enforces; longer inputs were silently truncated before
        if (rawPassword.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 72) {
            throw new IllegalArgumentException("password cannot be more than 72 bytes");
        }
        return BcryptUtil.bcryptHash(rawPassword.toString(), strength);
    }

    @Override
    public boolean matches(CharSequence rawPassword, String encodedPassword) {
        if (rawPassword == null || encodedPassword == null || encodedPassword.isEmpty()) {
            return false;
        }
        String hash = encodedPassword;
        // Elytron only parses the $2a$ prefix; 2b/2y share the algorithm
        if (hash.startsWith("$2b$") || hash.startsWith("$2y$")) {
            hash = "$2a$" + hash.substring(4);
        }
        if (!hash.startsWith("$2a$")) {
            return false;
        }
        try {
            BCryptPassword stored = (BCryptPassword) ModularCrypt.decode(hash);
            PasswordFactory factory =
                    PasswordFactory.getInstance(BCryptPassword.ALGORITHM_BCRYPT, PROVIDER);
            return factory.verify(factory.translate(stored), rawPassword.toString().toCharArray());
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    public boolean upgradeEncoding(String encodedPassword) {
        if (encodedPassword == null || encodedPassword.length() < 7) {
            return false;
        }
        try {
            return Integer.parseInt(encodedPassword.substring(4, 6)) < strength;
        } catch (NumberFormatException e) {
            return false;
        }
    }
}
