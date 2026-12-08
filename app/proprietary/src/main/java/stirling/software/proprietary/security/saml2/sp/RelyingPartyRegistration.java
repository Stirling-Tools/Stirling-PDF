package stirling.software.proprietary.security.saml2.sp;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.function.Consumer;

/** A SAML 2.0 relying party (this app) and the asserting party (the IdP) it trusts. */
public final class RelyingPartyRegistration {

    private final String registrationId;
    private final String entityId;
    private final String assertionConsumerServiceLocation;
    private final Saml2MessageBinding assertionConsumerServiceBinding;
    private final String singleLogoutServiceLocation;
    private final String singleLogoutServiceResponseLocation;
    private final List<Saml2MessageBinding> singleLogoutServiceBindings;
    private final String nameIdFormat;
    private final boolean authnRequestsSigned;
    private final List<Saml2X509Credential> signingX509Credentials;
    private final List<Saml2X509Credential> decryptionX509Credentials;
    private final AssertingPartyMetadata assertingPartyMetadata;

    private RelyingPartyRegistration(Builder b) {
        this.registrationId = b.registrationId;
        this.entityId = b.entityId;
        this.assertionConsumerServiceLocation = b.assertionConsumerServiceLocation;
        this.assertionConsumerServiceBinding = b.assertionConsumerServiceBinding;
        this.singleLogoutServiceLocation = b.singleLogoutServiceLocation;
        this.singleLogoutServiceResponseLocation = b.singleLogoutServiceResponseLocation;
        this.singleLogoutServiceBindings = List.copyOf(b.singleLogoutServiceBindings);
        this.nameIdFormat = b.nameIdFormat;
        this.authnRequestsSigned = b.authnRequestsSigned;
        this.signingX509Credentials = List.copyOf(b.signingX509Credentials);
        this.decryptionX509Credentials = List.copyOf(b.decryptionX509Credentials);
        this.assertingPartyMetadata = b.assertingParty.build();
    }

    public String getRegistrationId() {
        return registrationId;
    }

    public String getEntityId() {
        return entityId;
    }

    public String getAssertionConsumerServiceLocation() {
        return assertionConsumerServiceLocation;
    }

    public Saml2MessageBinding getAssertionConsumerServiceBinding() {
        return assertionConsumerServiceBinding;
    }

    public String getSingleLogoutServiceLocation() {
        return singleLogoutServiceLocation;
    }

    public String getSingleLogoutServiceResponseLocation() {
        return singleLogoutServiceResponseLocation;
    }

    public Collection<Saml2MessageBinding> getSingleLogoutServiceBindings() {
        return singleLogoutServiceBindings;
    }

    public String getNameIdFormat() {
        return nameIdFormat;
    }

    public boolean isAuthnRequestsSigned() {
        return authnRequestsSigned;
    }

    public Collection<Saml2X509Credential> getSigningX509Credentials() {
        return signingX509Credentials;
    }

    public Collection<Saml2X509Credential> getDecryptionX509Credentials() {
        return decryptionX509Credentials;
    }

    public AssertingPartyMetadata getAssertingPartyMetadata() {
        return assertingPartyMetadata;
    }

    public static Builder withRegistrationId(String registrationId) {
        return new Builder(registrationId);
    }

    public Builder mutate() {
        Builder b = new Builder(registrationId);
        b.entityId = entityId;
        b.assertionConsumerServiceLocation = assertionConsumerServiceLocation;
        b.assertionConsumerServiceBinding = assertionConsumerServiceBinding;
        b.singleLogoutServiceLocation = singleLogoutServiceLocation;
        b.singleLogoutServiceResponseLocation = singleLogoutServiceResponseLocation;
        b.singleLogoutServiceBindings.addAll(singleLogoutServiceBindings);
        b.nameIdFormat = nameIdFormat;
        b.authnRequestsSigned = authnRequestsSigned;
        b.signingX509Credentials.addAll(signingX509Credentials);
        b.decryptionX509Credentials.addAll(decryptionX509Credentials);
        b.assertingParty = assertingPartyMetadata.mutate();
        return b;
    }

    /** The IdP's entity id, keys and endpoints. */
    public static final class AssertingPartyMetadata {
        private final String entityId;
        private final boolean wantAuthnRequestsSigned;
        private final List<String> signingAlgorithms;
        private final List<Saml2X509Credential> verificationX509Credentials;
        private final String singleSignOnServiceLocation;
        private final Saml2MessageBinding singleSignOnServiceBinding;
        private final String singleLogoutServiceLocation;
        private final String singleLogoutServiceResponseLocation;
        private final Saml2MessageBinding singleLogoutServiceBinding;

        private AssertingPartyMetadata(AssertingPartyBuilder b) {
            this.entityId = b.entityId;
            this.wantAuthnRequestsSigned = b.wantAuthnRequestsSigned;
            this.signingAlgorithms = List.copyOf(b.signingAlgorithms);
            this.verificationX509Credentials = List.copyOf(b.verificationX509Credentials);
            this.singleSignOnServiceLocation = b.singleSignOnServiceLocation;
            this.singleSignOnServiceBinding = b.singleSignOnServiceBinding;
            this.singleLogoutServiceLocation = b.singleLogoutServiceLocation;
            this.singleLogoutServiceResponseLocation = b.singleLogoutServiceResponseLocation;
            this.singleLogoutServiceBinding = b.singleLogoutServiceBinding;
        }

        public String getEntityId() {
            return entityId;
        }

        public boolean getWantAuthnRequestsSigned() {
            return wantAuthnRequestsSigned;
        }

        public List<String> getSigningAlgorithms() {
            return signingAlgorithms;
        }

        public Collection<Saml2X509Credential> getVerificationX509Credentials() {
            return verificationX509Credentials;
        }

        public String getSingleSignOnServiceLocation() {
            return singleSignOnServiceLocation;
        }

        public Saml2MessageBinding getSingleSignOnServiceBinding() {
            return singleSignOnServiceBinding;
        }

        public String getSingleLogoutServiceLocation() {
            return singleLogoutServiceLocation;
        }

        public String getSingleLogoutServiceResponseLocation() {
            return singleLogoutServiceResponseLocation;
        }

        public Saml2MessageBinding getSingleLogoutServiceBinding() {
            return singleLogoutServiceBinding;
        }

        AssertingPartyBuilder mutate() {
            AssertingPartyBuilder b = new AssertingPartyBuilder();
            b.entityId = entityId;
            b.wantAuthnRequestsSigned = wantAuthnRequestsSigned;
            b.signingAlgorithms.clear();
            b.signingAlgorithms.addAll(signingAlgorithms);
            b.verificationX509Credentials.addAll(verificationX509Credentials);
            b.singleSignOnServiceLocation = singleSignOnServiceLocation;
            b.singleSignOnServiceBinding = singleSignOnServiceBinding;
            b.singleLogoutServiceLocation = singleLogoutServiceLocation;
            b.singleLogoutServiceResponseLocation = singleLogoutServiceResponseLocation;
            b.singleLogoutServiceBinding = singleLogoutServiceBinding;
            return b;
        }
    }

    public static final class AssertingPartyBuilder {
        private String entityId;
        private boolean wantAuthnRequestsSigned = true;
        private final List<String> signingAlgorithms =
                new ArrayList<>(List.of("http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"));
        private final List<Saml2X509Credential> verificationX509Credentials = new ArrayList<>();
        private String singleSignOnServiceLocation;
        private Saml2MessageBinding singleSignOnServiceBinding = Saml2MessageBinding.REDIRECT;
        private String singleLogoutServiceLocation;
        private String singleLogoutServiceResponseLocation;
        private Saml2MessageBinding singleLogoutServiceBinding = Saml2MessageBinding.REDIRECT;

        public AssertingPartyBuilder entityId(String entityId) {
            this.entityId = entityId;
            return this;
        }

        public AssertingPartyBuilder wantAuthnRequestsSigned(boolean wantAuthnRequestsSigned) {
            this.wantAuthnRequestsSigned = wantAuthnRequestsSigned;
            return this;
        }

        public AssertingPartyBuilder signingAlgorithms(Consumer<List<String>> consumer) {
            consumer.accept(signingAlgorithms);
            return this;
        }

        public AssertingPartyBuilder verificationX509Credentials(
                Consumer<Collection<Saml2X509Credential>> consumer) {
            consumer.accept(verificationX509Credentials);
            return this;
        }

        public AssertingPartyBuilder singleSignOnServiceLocation(String location) {
            this.singleSignOnServiceLocation = location;
            return this;
        }

        public AssertingPartyBuilder singleSignOnServiceBinding(Saml2MessageBinding binding) {
            this.singleSignOnServiceBinding = binding;
            return this;
        }

        public AssertingPartyBuilder singleLogoutServiceLocation(String location) {
            this.singleLogoutServiceLocation = location;
            return this;
        }

        public AssertingPartyBuilder singleLogoutServiceResponseLocation(String location) {
            this.singleLogoutServiceResponseLocation = location;
            return this;
        }

        public AssertingPartyBuilder singleLogoutServiceBinding(Saml2MessageBinding binding) {
            this.singleLogoutServiceBinding = binding;
            return this;
        }

        AssertingPartyMetadata build() {
            return new AssertingPartyMetadata(this);
        }
    }

    public static final class Builder {
        private String registrationId;
        private String entityId = "{baseUrl}/saml2/service-provider-metadata/{registrationId}";
        private String assertionConsumerServiceLocation =
                "{baseUrl}/login/saml2/sso/{registrationId}";
        private Saml2MessageBinding assertionConsumerServiceBinding = Saml2MessageBinding.POST;
        private String singleLogoutServiceLocation;
        private String singleLogoutServiceResponseLocation;
        private final List<Saml2MessageBinding> singleLogoutServiceBindings = new ArrayList<>();
        private String nameIdFormat;
        private boolean authnRequestsSigned;
        private final List<Saml2X509Credential> signingX509Credentials = new ArrayList<>();
        private final List<Saml2X509Credential> decryptionX509Credentials = new ArrayList<>();
        private AssertingPartyBuilder assertingParty = new AssertingPartyBuilder();

        private Builder(String registrationId) {
            this.registrationId = registrationId;
        }

        public Builder registrationId(String registrationId) {
            this.registrationId = registrationId;
            return this;
        }

        public Builder entityId(String entityId) {
            this.entityId = entityId;
            return this;
        }

        public Builder signingX509Credentials(Consumer<Collection<Saml2X509Credential>> consumer) {
            consumer.accept(signingX509Credentials);
            return this;
        }

        public Builder decryptionX509Credentials(
                Consumer<Collection<Saml2X509Credential>> consumer) {
            consumer.accept(decryptionX509Credentials);
            return this;
        }

        public Builder assertionConsumerServiceLocation(String location) {
            this.assertionConsumerServiceLocation = location;
            return this;
        }

        public Builder assertionConsumerServiceBinding(Saml2MessageBinding binding) {
            this.assertionConsumerServiceBinding = binding;
            return this;
        }

        public Builder singleLogoutServiceBinding(Saml2MessageBinding binding) {
            singleLogoutServiceBindings.clear();
            singleLogoutServiceBindings.add(binding);
            return this;
        }

        public Builder singleLogoutServiceLocation(String location) {
            this.singleLogoutServiceLocation = location;
            return this;
        }

        public Builder singleLogoutServiceResponseLocation(String location) {
            this.singleLogoutServiceResponseLocation = location;
            return this;
        }

        public Builder nameIdFormat(String nameIdFormat) {
            this.nameIdFormat = nameIdFormat;
            return this;
        }

        public Builder authnRequestsSigned(boolean authnRequestsSigned) {
            this.authnRequestsSigned = authnRequestsSigned;
            return this;
        }

        public Builder assertingPartyMetadata(Consumer<AssertingPartyBuilder> consumer) {
            consumer.accept(assertingParty);
            return this;
        }

        public RelyingPartyRegistration build() {
            if (singleLogoutServiceResponseLocation == null) {
                singleLogoutServiceResponseLocation = singleLogoutServiceLocation;
            }
            if (singleLogoutServiceBindings.isEmpty()) {
                singleLogoutServiceBindings.add(Saml2MessageBinding.POST);
            }
            for (Saml2X509Credential c : signingX509Credentials) {
                if (!c.isSigningCredential()) {
                    throw new IllegalStateException(
                            "Signing credentials must have the SIGNING type");
                }
            }
            for (Saml2X509Credential c : assertingParty.verificationX509Credentials) {
                if (!c.isVerificationCredential()) {
                    throw new IllegalStateException(
                            "Verification credentials must have the VERIFICATION type");
                }
            }
            return new RelyingPartyRegistration(this);
        }
    }

    @Override
    public String toString() {
        return "RelyingPartyRegistration{registrationId='"
                + registrationId
                + "', entityId='"
                + entityId
                + "'}";
    }
}
