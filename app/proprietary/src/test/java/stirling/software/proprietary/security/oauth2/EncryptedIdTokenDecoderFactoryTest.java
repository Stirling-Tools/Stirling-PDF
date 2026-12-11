package stirling.software.proprietary.security.oauth2;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.Date;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.client.oidc.authentication.OidcIdTokenDecoderFactory;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;

import com.nimbusds.jose.EncryptionMethod;
import com.nimbusds.jose.JOSEObjectType;
import com.nimbusds.jose.JWEAlgorithm;
import com.nimbusds.jose.JWEHeader;
import com.nimbusds.jose.JWEObject;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.Payload;
import com.nimbusds.jose.crypto.ECDHEncrypter;
import com.nimbusds.jose.crypto.RSAEncrypter;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.ECKeyGenerator;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.PlainJWT;
import com.nimbusds.jwt.SignedJWT;
import com.sun.net.httpserver.HttpServer;

class EncryptedIdTokenDecoderFactoryTest {

    private static final String CLIENT_ID = "stirling";

    private static HttpServer jwksServer;
    private static RSAKey signingKey;
    private static RSAKey encryptionKey;
    private static String issuer;

    @BeforeAll
    static void startJwksServer() throws Exception {
        signingKey = new RSAKeyGenerator(2048).keyID("sig").generate();
        encryptionKey = new RSAKeyGenerator(2048).keyID("enc").generate();
        byte[] jwks =
                new JWKSet(signingKey.toPublicJWK()).toString().getBytes(StandardCharsets.UTF_8);
        jwksServer = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        jwksServer.createContext(
                "/jwks",
                exchange -> {
                    exchange.getResponseHeaders().add("Content-Type", "application/json");
                    exchange.sendResponseHeaders(200, jwks.length);
                    try (OutputStream out = exchange.getResponseBody()) {
                        out.write(jwks);
                    }
                });
        jwksServer.start();
        issuer = "http://127.0.0.1:" + jwksServer.getAddress().getPort() + "/application/o/pdf/";
    }

    @AfterAll
    static void stopJwksServer() {
        jwksServer.stop(0);
    }

    @Test
    void decodesAuthentikShapedEncryptedIdToken() throws Exception {
        String jwe = encryptRsa(signedIdToken(signingKey), encryptionKey);

        Jwt jwt = decoder(encryptionKey.toPrivateKey()).decode(jwe);

        assertThat(jwt.getSubject()).isEqualTo("user-1");
        assertThat(jwt.getClaimAsString("email")).isEqualTo("user@example.com");
        assertThat(jwt.getTokenValue().split("\\.")).hasSize(3);
    }

    @Test
    void plainSignedIdTokenStillWorksWithAndWithoutKey() throws Exception {
        String jws = signedIdToken(signingKey);

        assertThat(decoder(null).decode(jws).getSubject()).isEqualTo("user-1");
        assertThat(decoder(encryptionKey.toPrivateKey()).decode(jws).getSubject())
                .isEqualTo("user-1");
    }

    @Test
    void rejectsTamperedInnerSignature() throws Exception {
        String[] parts = signedIdToken(signingKey).split("\\.");
        char last = parts[2].charAt(parts[2].length() - 2);
        String badSig =
                parts[2].substring(0, parts[2].length() - 2)
                        + (last == 'A' ? 'B' : 'A')
                        + parts[2].charAt(parts[2].length() - 1);
        String jwe = encryptRsa(parts[0] + "." + parts[1] + "." + badSig, encryptionKey);

        assertThatThrownBy(() -> decoder(encryptionKey.toPrivateKey()).decode(jwe))
                .isInstanceOf(JwtException.class);
    }

    @Test
    void rejectsInnerTokenSignedByUntrustedKey() throws Exception {
        RSAKey rogue = new RSAKeyGenerator(2048).keyID("sig").generate();
        String jwe = encryptRsa(signedIdToken(rogue), encryptionKey);

        assertThatThrownBy(() -> decoder(encryptionKey.toPrivateKey()).decode(jwe))
                .isInstanceOf(JwtException.class);
    }

    @Test
    void rejectsWrongDecryptionKey() throws Exception {
        RSAKey other = new RSAKeyGenerator(2048).generate();
        String jwe = encryptRsa(signedIdToken(signingKey), encryptionKey);

        assertThatThrownBy(() -> decoder(other.toPrivateKey()).decode(jwe))
                .isInstanceOf(JwtException.class)
                .hasMessageContaining("Failed to decrypt ID token");
    }

    @Test
    void rejectsJweWhenNoKeyConfigured() throws Exception {
        String jwe = encryptRsa(signedIdToken(signingKey), encryptionKey);

        assertThatThrownBy(() -> decoder(null).decode(jwe))
                .isInstanceOf(JwtException.class)
                .hasMessageContaining("security.oauth2.idTokenDecryptionKey")
                .hasMessageContaining("turn off ID-token encryption");
    }

    @Test
    void rejectsJweWhenConfiguredKeyFailedToLoad() throws Exception {
        String jwe = encryptRsa(signedIdToken(signingKey), encryptionKey);
        JwtDecoder decoder =
                new EncryptedIdTokenDecoderFactory(new OidcIdTokenDecoderFactory(), null, true)
                        .createDecoder(registration());

        assertThatThrownBy(() -> decoder.decode(jwe))
                .isInstanceOf(JwtException.class)
                .hasMessageContaining("could not be loaded");
    }

    @Test
    void rejectsEncryptedUnsignedPayload() throws Exception {
        String plain = new PlainJWT(claims()).serialize();
        String jwe = encryptRsa(plain, encryptionKey);

        assertThatThrownBy(() -> decoder(encryptionKey.toPrivateKey()).decode(jwe))
                .isInstanceOf(JwtException.class)
                .hasMessageContaining("does not contain a signed JWT");
    }

    @Test
    void rejectsRsa15KeyWrap() throws Exception {
        JWEObject jwe =
                new JWEObject(
                        new JWEHeader(JWEAlgorithm.RSA1_5, EncryptionMethod.A128CBC_HS256),
                        new Payload(signedIdToken(signingKey)));
        jwe.encrypt(new RSAEncrypter(encryptionKey));

        assertThatThrownBy(() -> decoder(encryptionKey.toPrivateKey()).decode(jwe.serialize()))
                .isInstanceOf(JwtException.class)
                .hasMessageContaining("Unsupported ID token encryption algorithm");
    }

    @Test
    void rejectsDirectSymmetricKeyAlgorithm() throws Exception {
        String jwe =
                withHeader(
                        encryptRsa(signedIdToken(signingKey), encryptionKey),
                        "dir",
                        "A256CBC-HS512");

        assertThatThrownBy(() -> decoder(encryptionKey.toPrivateKey()).decode(jwe))
                .isInstanceOf(JwtException.class)
                .hasMessageContaining("Unsupported ID token encryption algorithm");
    }

    @Test
    void rejectsUnknownContentEncryption() throws Exception {
        String jwe =
                withHeader(
                        encryptRsa(signedIdToken(signingKey), encryptionKey),
                        "RSA-OAEP-256",
                        "X-UNKNOWN");

        assertThatThrownBy(() -> decoder(encryptionKey.toPrivateKey()).decode(jwe))
                .isInstanceOf(JwtException.class)
                .hasMessageContaining("Failed to decrypt ID token");
    }

    @Test
    void rejectsDoublyEncryptedPayload() throws Exception {
        String inner = encryptRsa(signedIdToken(signingKey), encryptionKey);
        String jwe = encryptRsa(inner, encryptionKey);

        assertThatThrownBy(() -> decoder(encryptionKey.toPrivateKey()).decode(jwe))
                .isInstanceOf(JwtException.class)
                .hasMessageContaining("does not contain a signed JWT");
    }

    @Test
    void decodesEcdhEsEncryptedIdToken() throws Exception {
        ECKey ecKey = new ECKeyGenerator(Curve.P_256).keyID("enc-ec").generate();
        JWEObject jwe =
                new JWEObject(
                        new JWEHeader.Builder(JWEAlgorithm.ECDH_ES_A256KW, EncryptionMethod.A256GCM)
                                .keyID("enc-ec")
                                .build(),
                        new Payload(signedIdToken(signingKey)));
        jwe.encrypt(new ECDHEncrypter(ecKey));

        Jwt jwt = decoder(ecKey.toPrivateKey()).decode(jwe.serialize());

        assertThat(jwt.getSubject()).isEqualTo("user-1");
    }

    private static JwtDecoder decoder(java.security.PrivateKey key) {
        return new EncryptedIdTokenDecoderFactory(new OidcIdTokenDecoderFactory(), key, key != null)
                .createDecoder(registration());
    }

    private static ClientRegistration registration() {
        return ClientRegistration.withRegistrationId("authentik")
                .clientId(CLIENT_ID)
                .clientSecret("secret")
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .redirectUri("{baseUrl}/login/oauth2/code/authentik")
                .scope("openid", "email")
                .authorizationUri(issuer + "authorize")
                .tokenUri(issuer + "token")
                .jwkSetUri("http://127.0.0.1:" + jwksServer.getAddress().getPort() + "/jwks")
                .issuerUri(issuer)
                .userNameAttributeName("email")
                .build();
    }

    private static JWTClaimsSet claims() {
        Instant now = Instant.now();
        return new JWTClaimsSet.Builder()
                .issuer(issuer)
                .subject("user-1")
                .audience(List.of(CLIENT_ID))
                .issueTime(Date.from(now))
                .expirationTime(Date.from(now.plusSeconds(300)))
                .jwtID(UUID.randomUUID().toString())
                .claim("email", "user@example.com")
                .build();
    }

    private static String signedIdToken(RSAKey key) throws Exception {
        SignedJWT jwt =
                new SignedJWT(
                        new JWSHeader.Builder(JWSAlgorithm.RS256)
                                .keyID(key.getKeyID())
                                .type(JOSEObjectType.JWT)
                                .build(),
                        claims());
        jwt.sign(new RSASSASigner(key));
        return jwt.serialize();
    }

    private static String withHeader(String jwe, String alg, String enc) {
        String[] parts = jwe.split("\\.", -1);
        String header = "{\"alg\":\"" + alg + "\",\"enc\":\"" + enc + "\"}";
        parts[0] =
                Base64.getUrlEncoder()
                        .withoutPadding()
                        .encodeToString(header.getBytes(StandardCharsets.UTF_8));
        return String.join(".", parts);
    }

    // Matches authentik's encrypt(): RSA-OAEP-256 + A256CBC-HS512, typ JWE, kid, no cty.
    private static String encryptRsa(String innerJws, RSAKey key) throws Exception {
        JWEObject jwe =
                new JWEObject(
                        new JWEHeader.Builder(
                                        JWEAlgorithm.RSA_OAEP_256, EncryptionMethod.A256CBC_HS512)
                                .type(new JOSEObjectType("JWE"))
                                .keyID(key.getKeyID())
                                .build(),
                        new Payload(innerJws));
        jwe.encrypt(new RSAEncrypter(key));
        return jwe.serialize();
    }
}
