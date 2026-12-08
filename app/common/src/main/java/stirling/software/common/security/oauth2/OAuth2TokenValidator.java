package stirling.software.common.security.oauth2;

@FunctionalInterface
public interface OAuth2TokenValidator<T> {

    OAuth2TokenValidatorResult validate(T token);
}
