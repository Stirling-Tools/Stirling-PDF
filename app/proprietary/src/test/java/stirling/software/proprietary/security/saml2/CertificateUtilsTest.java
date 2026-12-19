package stirling.software.proprietary.security.saml2;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.interfaces.ECPrivateKey;
import java.security.spec.ECGenParameterSpec;

import org.bouncycastle.asn1.sec.SECObjectIdentifiers;
import org.bouncycastle.asn1.x9.X962Parameters;
import org.bouncycastle.openssl.jcajce.JcaPEMWriter;
import org.bouncycastle.util.io.pem.PemObject;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ByteArrayResource;

class CertificateUtilsTest {

    @Test
    void readsTraditionalEcKeyWithLeadingParametersBlock() throws Exception {
        KeyPair pair = ecKeyPair();
        String pem =
                pem(new PemObject("EC PARAMETERS", SECObjectIdentifiers.secp256r1.getEncoded()))
                        + pem(sec1(pair));

        PrivateKey key = CertificateUtils.readAnyPrivateKey(resource(pem));

        assertThat(key.getAlgorithm()).isEqualTo("EC");
        assertThat(((ECPrivateKey) key).getS())
                .isEqualTo(((ECPrivateKey) pair.getPrivate()).getS());
    }

    @Test
    void readsTraditionalEcKeyWithoutParametersBlock() throws Exception {
        KeyPair pair = ecKeyPair();

        PrivateKey key = CertificateUtils.readAnyPrivateKey(resource(pem(sec1(pair))));

        assertThat(((ECPrivateKey) key).getS())
                .isEqualTo(((ECPrivateKey) pair.getPrivate()).getS());
    }

    @Test
    void rejectsParametersBlockWithoutKey() throws Exception {
        String pem =
                pem(new PemObject("EC PARAMETERS", SECObjectIdentifiers.secp256r1.getEncoded()));

        assertThatThrownBy(() -> CertificateUtils.readAnyPrivateKey(resource(pem)))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private static KeyPair ecKeyPair() throws Exception {
        KeyPairGenerator gen = KeyPairGenerator.getInstance("EC");
        gen.initialize(new ECGenParameterSpec("secp256r1"));
        return gen.generateKeyPair();
    }

    // SEC1 "EC PRIVATE KEY" with the curve OID, as `openssl ecparam -genkey` writes it.
    private static PemObject sec1(KeyPair pair) throws Exception {
        ECPrivateKey key = (ECPrivateKey) pair.getPrivate();
        byte[] der =
                new org.bouncycastle.asn1.sec.ECPrivateKey(
                                256, key.getS(), new X962Parameters(SECObjectIdentifiers.secp256r1))
                        .getEncoded();
        return new PemObject("EC PRIVATE KEY", der);
    }

    private static String pem(Object object) throws Exception {
        StringWriter out = new StringWriter();
        try (JcaPEMWriter writer = new JcaPEMWriter(out)) {
            writer.writeObject(object);
        }
        return out.toString();
    }

    private static ByteArrayResource resource(String pem) {
        return new ByteArrayResource(pem.getBytes(StandardCharsets.UTF_8));
    }
}
