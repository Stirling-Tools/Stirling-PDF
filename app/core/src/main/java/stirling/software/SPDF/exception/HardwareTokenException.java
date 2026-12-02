package stirling.software.SPDF.exception;

/**
 * A token read or login that failed for a reason the user can act on. Answered as a 400 whose body
 * carries {@code code}, so the frontend never has to read the localized message to tell a wrong PIN
 * from an unplugged key. Must stay in sync with {@code HardwareErrorCode} in the frontend's
 * hardwareSigningService.ts.
 */
public class HardwareTokenException extends IllegalArgumentException {

    public enum Code {
        PIN_INCORRECT,
        /** Wrong PIN, and the token reports few tries left. */
        PIN_COUNT_LOW,
        /** Wrong PIN, and the next wrong one locks the token. */
        PIN_FINAL_TRY,
        PIN_LOCKED,
        TOKEN_ABSENT
    }

    private final Code code;

    public HardwareTokenException(Code code, String message) {
        super(message);
        this.code = code;
    }

    public Code code() {
        return code;
    }
}
