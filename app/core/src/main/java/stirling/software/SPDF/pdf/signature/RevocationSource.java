package stirling.software.SPDF.pdf.signature;

import java.io.IOException;
import java.security.cert.X509Certificate;

/**
 * Supplies the evidence long-term validation needs: revocation data and issuer certificates a
 * signer's chain left out. Each method returns null if none is available.
 */
public interface RevocationSource {

    /** A DER-encoded, successful OCSPResponse covering {@code cert}. */
    byte[] fetchOcsp(X509Certificate cert, X509Certificate issuer) throws IOException;

    /** A DER-encoded CRL from the certificate's distribution point. */
    byte[] fetchCrl(X509Certificate cert) throws IOException;

    /** The certificate that issued {@code cert}, from its authority information access. */
    default X509Certificate fetchIssuer(X509Certificate cert) throws IOException {
        return null;
    }
}
