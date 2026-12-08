package stirling.software.proprietary.security.saml2.sp;

/** SAML 2.0 HTTP bindings. */
public enum Saml2MessageBinding {
    POST("urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"),
    REDIRECT("urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect");

    private final String urn;

    Saml2MessageBinding(String urn) {
        this.urn = urn;
    }

    public String getUrn() {
        return urn;
    }
}
