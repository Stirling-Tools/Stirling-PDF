package stirling.software.common.security;

/** Security failure; mirrors the exception callers already catch. */
public class ProviderNotFoundException extends AuthenticationException {

    public ProviderNotFoundException(String message) {
        super(message);
    }

    public ProviderNotFoundException(String message, Throwable cause) {
        super(message, cause);
    }
}
