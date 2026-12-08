package stirling.software.proprietary.security.saml2.sp;

import stirling.software.common.security.AuthenticationException;

/** A SAML 2.0 login failure carrying a {@link Saml2Error}. */
public class Saml2AuthenticationException extends AuthenticationException {

    private final Saml2Error error;

    public Saml2AuthenticationException(Saml2Error error) {
        this(error, error.getDescription());
    }

    public Saml2AuthenticationException(Saml2Error error, Throwable cause) {
        this(error, cause.getMessage(), cause);
    }

    public Saml2AuthenticationException(Saml2Error error, String message) {
        super(message);
        this.error = error;
    }

    public Saml2AuthenticationException(Saml2Error error, String message, Throwable cause) {
        super(message, cause);
        this.error = error;
    }

    public Saml2Error getSaml2Error() {
        return error;
    }

    @Override
    public String toString() {
        return "Saml2AuthenticationException{error=" + error + "}";
    }
}
