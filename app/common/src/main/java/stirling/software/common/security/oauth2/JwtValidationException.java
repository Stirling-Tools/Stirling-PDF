package stirling.software.common.security.oauth2;

import java.util.Collection;
import java.util.List;

import stirling.software.common.security.BadJwtException;
import stirling.software.common.security.OAuth2Error;

public class JwtValidationException extends BadJwtException {

    private final Collection<OAuth2Error> errors;

    public JwtValidationException(String message, Collection<OAuth2Error> errors) {
        super(message);
        this.errors = List.copyOf(errors);
    }

    public Collection<OAuth2Error> getErrors() {
        return errors;
    }
}
