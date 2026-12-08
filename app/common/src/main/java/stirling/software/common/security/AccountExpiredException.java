package stirling.software.common.security;

public class AccountExpiredException extends AccountStatusException {

    public AccountExpiredException(String message) {
        super(message);
    }
}
