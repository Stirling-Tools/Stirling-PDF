package stirling.software.SPDF.service.pkcs11;

import java.nio.charset.StandardCharsets;
import java.security.cert.X509Certificate;
import java.util.HexFormat;

import javax.security.auth.x500.X500Principal;

/**
 * The alias SunPKCS11's keystore gives a certificate once logged in, worked out before login. A
 * PIN-pad token is signed with the alias listed here, without an unlocked listing in between, so
 * this must stay in sync with {@code P11KeyStore.mapLabels} and {@code mapPrivateKeys}: the label,
 * else the {@code CKA_ID} (as text when every byte is a PrintableString character, else {@code 0x}
 * and lower-case hex), and {@code label/issuer/serial} when certificates share a label.
 *
 * <p>Only certificates readable before login are counted, so a label shared with a private
 * certificate still differs after login; signing then finds the entry by the fingerprint the
 * request carries.
 */
final class Pkcs11Aliases {

    private static final String SEPARATOR = "/";

    private Pkcs11Aliases() {}

    /**
     * The certificate's label as the keystore groups by, or null when it has neither label nor ID.
     */
    static String labelOf(String label, byte[] id) {
        if (label != null) {
            return label;
        }
        return id == null ? null : idText(id);
    }

    /**
     * @param sharedLabel another certificate on the token has the same {@link #labelOf} value
     */
    static String alias(String label, X509Certificate cert, boolean sharedLabel) {
        if (!sharedLabel) {
            return label;
        }
        return label
                + SEPARATOR
                + cert.getIssuerX500Principal().getName(X500Principal.CANONICAL)
                + SEPARATOR
                + cert.getSerialNumber();
    }

    static String idText(byte[] id) {
        for (byte b : id) {
            if (!isPrintableStringChar((char) b)) {
                return "0x" + HexFormat.of().formatHex(id);
            }
        }
        return new String(id, StandardCharsets.UTF_8);
    }

    // X.680 PrintableString, as sun.security.util.DerValue.isPrintableStringChar defines it.
    private static boolean isPrintableStringChar(char ch) {
        return (ch >= 'a' && ch <= 'z')
                || (ch >= 'A' && ch <= 'Z')
                || (ch >= '0' && ch <= '9')
                || " '()+,-./:=?".indexOf(ch) >= 0;
    }
}
