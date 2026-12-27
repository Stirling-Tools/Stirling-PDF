package stirling.software.SPDF.controller.api.security;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.math.BigInteger;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.util.Date;

import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter;
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder;
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder;
import org.junit.jupiter.api.Test;

class CertSignSignerNameTest {

    @Test
    void aCommonNameSharingItsRdnWithTheCountryIsStillTheSigner() throws Exception {
        assertEquals("Bilogic", signerName("CN=Bilogic+C=SG, O=ACME"));
    }

    @Test
    void anEscapedCommaInTheCommonNameIsShownPlain() throws Exception {
        assertEquals("Doe, Jane", signerName("CN=Doe\\, Jane, O=Agency"));
    }

    private static String signerName(String subjectDn) throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        KeyPair pair = generator.generateKeyPair();
        X500Name subject = new X500Name(subjectDn);
        Date now = new Date();
        X509Certificate cert =
                new JcaX509CertificateConverter()
                        .getCertificate(
                                new JcaX509v3CertificateBuilder(
                                                subject,
                                                BigInteger.ONE,
                                                now,
                                                new Date(now.getTime() + 86_400_000L),
                                                subject,
                                                pair.getPublic())
                                        .build(
                                                new JcaContentSignerBuilder("SHA256withRSA")
                                                        .build(pair.getPrivate())));
        KeyStore keystore = KeyStore.getInstance("PKCS12");
        keystore.load(null);
        char[] pin = "pw".toCharArray();
        keystore.setKeyEntry("signer", pair.getPrivate(), pin, new Certificate[] {cert});
        return new CertSignController.CreateSignature(keystore, pin).signerName();
    }
}
