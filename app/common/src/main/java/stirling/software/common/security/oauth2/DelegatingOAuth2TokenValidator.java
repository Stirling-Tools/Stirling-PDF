package stirling.software.common.security.oauth2;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

import stirling.software.common.security.OAuth2Error;

public final class DelegatingOAuth2TokenValidator<T> implements OAuth2TokenValidator<T> {

    private final List<OAuth2TokenValidator<T>> validators;

    @SafeVarargs
    public DelegatingOAuth2TokenValidator(OAuth2TokenValidator<T>... validators) {
        this(List.of(validators));
    }

    public DelegatingOAuth2TokenValidator(Collection<OAuth2TokenValidator<T>> validators) {
        if (validators == null || validators.isEmpty()) {
            throw new IllegalArgumentException("validators cannot be null or empty");
        }
        this.validators = List.copyOf(validators);
    }

    @Override
    public OAuth2TokenValidatorResult validate(T token) {
        List<OAuth2Error> errors = new ArrayList<>();
        for (OAuth2TokenValidator<T> v : validators) {
            errors.addAll(v.validate(token).getErrors());
        }
        return OAuth2TokenValidatorResult.failure(errors);
    }
}
