package stirling.software.common.security.oauth2;

import java.util.Collection;
import java.util.List;

import stirling.software.common.security.OAuth2Error;

public final class OAuth2TokenValidatorResult {

    private static final OAuth2TokenValidatorResult SUCCESS =
            new OAuth2TokenValidatorResult(List.of());

    private final Collection<OAuth2Error> errors;

    private OAuth2TokenValidatorResult(Collection<OAuth2Error> errors) {
        this.errors = List.copyOf(errors);
    }

    public boolean hasErrors() {
        return !errors.isEmpty();
    }

    public Collection<OAuth2Error> getErrors() {
        return errors;
    }

    public static OAuth2TokenValidatorResult success() {
        return SUCCESS;
    }

    public static OAuth2TokenValidatorResult failure(OAuth2Error... errors) {
        return failure(List.of(errors));
    }

    public static OAuth2TokenValidatorResult failure(Collection<OAuth2Error> errors) {
        return errors.isEmpty() ? SUCCESS : new OAuth2TokenValidatorResult(errors);
    }
}
