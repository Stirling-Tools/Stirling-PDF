package stirling.software.common.security;

public class CredentialsExpiredException extends AccountStatusException {

    public CredentialsExpiredException(String message) {
        super(message);
    }
}
