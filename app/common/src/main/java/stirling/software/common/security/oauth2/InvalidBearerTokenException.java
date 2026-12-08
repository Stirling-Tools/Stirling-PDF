package stirling.software.common.security.oauth2;

import stirling.software.common.security.OAuth2AuthenticationException;
import stirling.software.common.security.OAuth2Error;

public class InvalidBearerTokenException extends OAuth2AuthenticationException {

    public InvalidBearerTokenException(String description) {
        super(
                new OAuth2Error(
                        "invalid_token",
                        description,
                        "https://tools.ietf.org/html/rfc6750#section-3.1"),
                description);
    }

    public InvalidBearerTokenException(String description, Throwable cause) {
        super(
                new OAuth2Error(
                        "invalid_token",
                        description,
                        "https://tools.ietf.org/html/rfc6750#section-3.1"),
                description,
                cause);
    }
}
