package stirling.software.common.security;

public abstract class AccountStatusException extends AuthenticationException {

    protected AccountStatusException(String message) {
        super(message);
    }

    protected AccountStatusException(String message, Throwable cause) {
        super(message, cause);
    }
}
