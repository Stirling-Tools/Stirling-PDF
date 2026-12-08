package stirling.software.proprietary.security.saml2.sp;

/** An internal SAML processing failure. */
public class Saml2Exception extends RuntimeException {

    public Saml2Exception(String message) {
        super(message);
    }

    public Saml2Exception(Throwable cause) {
        super(cause);
    }

    public Saml2Exception(String message, Throwable cause) {
        super(message, cause);
    }
}
