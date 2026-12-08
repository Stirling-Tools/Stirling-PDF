package stirling.software.common.security;

public class RememberMeAuthenticationException extends AuthenticationException {

    public RememberMeAuthenticationException(String message) {
        super(message);
    }

    public RememberMeAuthenticationException(String message, Throwable cause) {
        super(message, cause);
    }
}
