package stirling.software.proprietary.security.oauth2;

import java.security.PrivateKey;
import java.text.ParseException;
import java.util.Set;

import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtDecoderFactory;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWEAlgorithm;
import com.nimbusds.jose.JWEDecrypter;
import com.nimbusds.jose.JWEObject;
import com.nimbusds.jose.JWSObject;
import com.nimbusds.jose.crypto.factories.DefaultJWEDecrypterFactory;

/**
 * Accepts ID tokens that the IdP signs and then encrypts (nested JWE, e.g. authentik with an
 * Encryption Key). The JWE is decrypted and the inner JWS goes to the normal OIDC decoder.
 */
public class EncryptedIdTokenDecoderFactory implements JwtDecoderFactory<ClientRegistration> {

    static final String NO_KEY_MESSAGE =
            "Your identity provider encrypts ID tokens; configure"
                    + " security.oauth2.idTokenDecryptionKey or turn off ID-token encryption";
    static final String KEY_UNREADABLE_MESSAGE =
            "Your identity provider encrypts ID tokens but security.oauth2.idTokenDecryptionKey"
                    + " could not be loaded; check the startup log";

    // RSA1_5 is left out on purpose (padding-oracle prone).
    private static final Set<JWEAlgorithm> ALLOWED_ALGS =
            Set.of(
                    JWEAlgorithm.RSA_OAEP,
                    JWEAlgorithm.RSA_OAEP_256,
                    JWEAlgorithm.RSA_OAEP_384,
                    JWEAlgorithm.RSA_OAEP_512,
                    JWEAlgorithm.ECDH_ES,
                    JWEAlgorithm.ECDH_ES_A128KW,
                    JWEAlgorithm.ECDH_ES_A192KW,
                    JWEAlgorithm.ECDH_ES_A256KW);

    private final JwtDecoderFactory<ClientRegistration> delegate;
    private final PrivateKey decryptionKey;
    private final boolean keyConfigured;
    private final DefaultJWEDecrypterFactory decrypterFactory = new DefaultJWEDecrypterFactory();

    /**
     * @param decryptionKey key for JWE ID tokens, or null when none is usable
     * @param keyConfigured whether a key was set in settings, even if it failed to load
     */
    public EncryptedIdTokenDecoderFactory(
            JwtDecoderFactory<ClientRegistration> delegate,
            PrivateKey decryptionKey,
            boolean keyConfigured) {
        this.delegate = delegate;
        this.decryptionKey = decryptionKey;
        this.keyConfigured = keyConfigured;
    }

    @Override
    public JwtDecoder createDecoder(ClientRegistration clientRegistration) {
        JwtDecoder inner = delegate.createDecoder(clientRegistration);
        return token -> inner.decode(isJwe(token) ? decrypt(token) : token);
    }

    private static boolean isJwe(String token) {
        return token != null && token.chars().filter(c -> c == '.').count() == 4;
    }

    private String decrypt(String token) {
        if (decryptionKey == null) {
            throw new BadJwtException(keyConfigured ? KEY_UNREADABLE_MESSAGE : NO_KEY_MESSAGE);
        }
        JWEObject jwe;
        try {
            jwe = JWEObject.parse(token);
        } catch (ParseException e) {
            throw new BadJwtException("Malformed encrypted ID token: " + e.getMessage(), e);
        }
        JWEAlgorithm alg = jwe.getHeader().getAlgorithm();
        if (!ALLOWED_ALGS.contains(alg)) {
            throw new BadJwtException("Unsupported ID token encryption algorithm: " + alg);
        }
        try {
            JWEDecrypter decrypter =
                    decrypterFactory.createJWEDecrypter(jwe.getHeader(), decryptionKey);
            jwe.decrypt(decrypter);
        } catch (JOSEException e) {
            throw new BadJwtException("Failed to decrypt ID token: " + e.getMessage(), e);
        }
        String payload = jwe.getPayload().toString();
        try {
            JWSObject.parse(payload);
        } catch (ParseException e) {
            throw new BadJwtException("Encrypted ID token does not contain a signed JWT", e);
        }
        return payload;
    }
}
