package stirling.software.SPDF.service.keysource;

import java.util.List;
import java.util.Locale;
import java.util.Optional;

import stirling.software.SPDF.exception.HardwareTokenException.Code;

/**
 * Classifies a failed PKCS#11 login or token read. SunPKCS11 wraps the module's return value in
 * layers of {@code LoginException} and {@code ProviderException}, so the {@code CKR_*} name in the
 * message chain is the one stable signal; the token's PIN counter flags, read after the failure,
 * refine a wrong PIN into how close the token is to locking.
 */
public final class PinFailures {

    // CK_TOKEN_INFO flags, OASIS PKCS#11 v3.1 section 3.2.
    public static final long CKF_LOGIN_REQUIRED = 0x4L;
    public static final long CKF_PROTECTED_AUTHENTICATION_PATH = 0x100L;
    public static final long CKF_USER_PIN_COUNT_LOW = 0x10000L;
    public static final long CKF_USER_PIN_FINAL_TRY = 0x20000L;
    public static final long CKF_USER_PIN_LOCKED = 0x40000L;

    // Every other CKR_PIN_* (INCORRECT, INVALID, LEN_RANGE, EXPIRED) reads as a wrong PIN, so a
    // caller never retries a login that may have spent one of the token's tries.
    private static final String ANY_PIN_FAILURE = "CKR_PIN_";

    // The last three are SunPKCS11's own wording when it finds no token in the configured slot.
    private static final List<String> TOKEN_ABSENT =
            List.of(
                    "CKR_TOKEN_NOT_PRESENT",
                    "CKR_DEVICE_REMOVED",
                    "CKR_SLOT_ID_INVALID",
                    "NO TOKEN PRESENT",
                    "TOKEN HAS BEEN REMOVED",
                    "TOKEN ONLY HAS 0 SLOTS");

    private PinFailures() {}

    /**
     * The code for a failure, or empty when it is neither a PIN problem nor a missing token.
     *
     * @param tokenFlags the token's {@code CK_TOKEN_INFO.flags} read after the failure, empty when
     *     the token could not be read
     */
    public static Optional<Code> classify(Throwable failure, Optional<Long> tokenFlags) {
        String chain = messages(failure);
        if (chain.contains("CKR_PIN_LOCKED")) {
            return Optional.of(Code.PIN_LOCKED);
        }
        if (chain.contains(ANY_PIN_FAILURE)
                || hasCause(failure, javax.security.auth.login.FailedLoginException.class)) {
            return Optional.of(tokenFlags.map(PinFailures::wrongPin).orElse(Code.PIN_INCORRECT));
        }
        if (TOKEN_ABSENT.stream().anyMatch(chain::contains)) {
            return Optional.of(Code.TOKEN_ABSENT);
        }
        return Optional.empty();
    }

    /** A wrong PIN, refined by how many tries the token says are left. */
    static Code wrongPin(long tokenFlags) {
        if ((tokenFlags & CKF_USER_PIN_LOCKED) != 0) {
            return Code.PIN_LOCKED;
        }
        if ((tokenFlags & CKF_USER_PIN_FINAL_TRY) != 0) {
            return Code.PIN_FINAL_TRY;
        }
        if ((tokenFlags & CKF_USER_PIN_COUNT_LOW) != 0) {
            return Code.PIN_COUNT_LOW;
        }
        return Code.PIN_INCORRECT;
    }

    private static String messages(Throwable failure) {
        StringBuilder all = new StringBuilder();
        for (Throwable t = failure; t != null; t = t.getCause()) {
            all.append(t.getMessage()).append('\n');
            if (t.getCause() == t) {
                break;
            }
        }
        return all.toString().toUpperCase(Locale.ROOT);
    }

    private static boolean hasCause(Throwable failure, Class<? extends Throwable> type) {
        for (Throwable t = failure; t != null; t = t.getCause()) {
            if (type.isInstance(t)) {
                return true;
            }
            if (t.getCause() == t) {
                break;
            }
        }
        return false;
    }
}
