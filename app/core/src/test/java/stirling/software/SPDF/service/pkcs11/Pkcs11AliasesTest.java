package stirling.software.SPDF.service.pkcs11;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.nio.charset.StandardCharsets;
import java.security.cert.X509Certificate;

import org.junit.jupiter.api.Test;

class Pkcs11AliasesTest {

    @Test
    void labelWinsThenPrintableIdThenHexId() {
        assertEquals("Sign key", Pkcs11Aliases.labelOf("Sign key", new byte[] {1}));
        assertEquals(
                "PIV AUTH key",
                Pkcs11Aliases.labelOf(null, "PIV AUTH key".getBytes(StandardCharsets.UTF_8)));
        assertEquals("0x01ab", Pkcs11Aliases.labelOf(null, new byte[] {0x01, (byte) 0xAB}));
        assertNull(Pkcs11Aliases.labelOf(null, null));
    }

    @Test
    void idWithANonPrintableStringCharacterIsHex() {
        // '_' and '@' are outside PrintableString, so the keystore falls back to hex.
        assertEquals("0x615f62", Pkcs11Aliases.idText("a_b".getBytes(StandardCharsets.UTF_8)));
        assertEquals("a b", Pkcs11Aliases.idText("a b".getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void sharedLabelAddsIssuerAndDecimalSerial() throws Exception {
        X509Certificate cert = TestCertificates.issue("CN=Signer", 255, false, 0);
        assertEquals("Certificate", Pkcs11Aliases.alias("Certificate", cert, false));
        assertEquals("Certificate/cn=test ca/255", Pkcs11Aliases.alias("Certificate", cert, true));
    }
}
