package stirling.software.proprietary.security.saml2.sp;

import java.io.Serializable;

/** A signed AuthnRequest to POST to the IdP, kept until its response arrives. */
public class Saml2PostAuthenticationRequest implements Serializable {

    private final String samlRequest;
    private final String relayState;
    private final String authenticationRequestUri;
    private final String relyingPartyRegistrationId;
    private final String id;

    private Saml2PostAuthenticationRequest(Builder b) {
        this.samlRequest = b.samlRequest;
        this.relayState = b.relayState;
        this.authenticationRequestUri = b.authenticationRequestUri;
        this.relyingPartyRegistrationId = b.relyingPartyRegistrationId;
        this.id = b.id;
    }

    public String getSamlRequest() {
        return samlRequest;
    }

    public String getRelayState() {
        return relayState;
    }

    public String getAuthenticationRequestUri() {
        return authenticationRequestUri;
    }

    public String getRelyingPartyRegistrationId() {
        return relyingPartyRegistrationId;
    }

    public String getId() {
        return id;
    }

    public Saml2MessageBinding getBinding() {
        return Saml2MessageBinding.POST;
    }

    public static Builder withRelyingPartyRegistration(RelyingPartyRegistration registration) {
        Builder b = new Builder();
        b.authenticationRequestUri =
                registration.getAssertingPartyMetadata().getSingleSignOnServiceLocation();
        b.relyingPartyRegistrationId = registration.getRegistrationId();
        return b;
    }

    public static final class Builder {
        private String samlRequest;
        private String relayState;
        private String authenticationRequestUri;
        private String relyingPartyRegistrationId;
        private String id;

        private Builder() {}

        public Builder samlRequest(String samlRequest) {
            this.samlRequest = samlRequest;
            return this;
        }

        public Builder relayState(String relayState) {
            this.relayState = relayState;
            return this;
        }

        public Builder authenticationRequestUri(String uri) {
            this.authenticationRequestUri = uri;
            return this;
        }

        public Builder id(String id) {
            this.id = id;
            return this;
        }

        public Saml2PostAuthenticationRequest build() {
            return new Saml2PostAuthenticationRequest(this);
        }
    }
}
