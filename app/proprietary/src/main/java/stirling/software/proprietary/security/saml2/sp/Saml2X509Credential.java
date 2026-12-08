package stirling.software.proprietary.security.saml2.sp;

import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.EnumSet;
import java.util.Set;

/** An X.509 certificate, with its private key for signing or decryption. */
public final class Saml2X509Credential {

    /** What a credential is used for. */
    public enum Saml2X509CredentialType {
        VERIFICATION,
        ENCRYPTION,
        SIGNING,
        DECRYPTION
    }

    private final PrivateKey privateKey;
    private final X509Certificate certificate;
    private final Set<Saml2X509CredentialType> credentialTypes;

    public Saml2X509Credential(X509Certificate certificate, Saml2X509CredentialType... types) {
        this(null, certificate, types);
        for (Saml2X509CredentialType type : types) {
            if (type == Saml2X509CredentialType.SIGNING
                    || type == Saml2X509CredentialType.DECRYPTION) {
                throw new IllegalArgumentException(type + " credentials need a private key");
            }
        }
    }

    public Saml2X509Credential(
            X509Certificate certificate, PrivateKey privateKey, Saml2X509CredentialType... types) {
        if (certificate == null) {
            throw new IllegalArgumentException("certificate cannot be null");
        }
        if (types == null || types.length == 0) {
            throw new IllegalArgumentException("credential types cannot be empty");
        }
        this.privateKey = privateKey;
        this.certificate = certificate;
        this.credentialTypes = EnumSet.copyOf(Set.of(types));
    }

    public static Saml2X509Credential verification(X509Certificate certificate) {
        return new Saml2X509Credential(certificate, Saml2X509CredentialType.VERIFICATION);
    }

    public static Saml2X509Credential signing(X509Certificate certificate, PrivateKey key) {
        return new Saml2X509Credential(certificate, key, Saml2X509CredentialType.SIGNING);
    }

    public PrivateKey getPrivateKey() {
        return privateKey;
    }

    public X509Certificate getCertificate() {
        return certificate;
    }

    public Set<Saml2X509CredentialType> getCredentialTypes() {
        return credentialTypes;
    }

    public boolean isSigningCredential() {
        return credentialTypes.contains(Saml2X509CredentialType.SIGNING);
    }

    public boolean isVerificationCredential() {
        return credentialTypes.contains(Saml2X509CredentialType.VERIFICATION);
    }
}
