package stirling.software.SPDF.pdf.signature;

import java.io.IOException;
import java.security.cert.X509Certificate;
import java.time.Duration;
import java.util.function.Predicate;

/**
 * Supplies the evidence long-term validation needs: revocation data and issuer certificates a
 * signer's chain left out. Each method returns null if none is available.
 *
 * <p>Revocation fetches try each published location in turn and return the first candidate {@code
 * accept} admits, so a stale or wrongly signed answer from one responder does not hide a usable one
 * from the next. An exception {@code accept} throws ends the search and propagates.
 */
public interface RevocationSource {

    /** This source with every fetch together held to {@code budget}; spent, it finds nothing. */
    default RevocationSource within(Duration budget) {
        return this;
    }

    /** A DER-encoded, successful OCSPResponse covering {@code cert}. */
    byte[] fetchOcsp(X509Certificate cert, X509Certificate issuer, Predicate<byte[]> accept)
            throws IOException;

    /** A DER-encoded CRL from one of the certificate's distribution points. */
    byte[] fetchCrl(X509Certificate cert, Predicate<byte[]> accept) throws IOException;

    /**
     * A DER-encoded CRL from one of the certificate's distribution points limited to some
     * revocation reasons, which can prove a revocation it lists but never that the certificate is
     * good. Tried in turn like {@link #fetchCrl}.
     */
    default byte[] fetchReasonLimitedCrl(X509Certificate cert, Predicate<byte[]> accept)
            throws IOException {
        return null;
    }

    /** The certificate that issued {@code cert}, from its authority information access. */
    default X509Certificate fetchIssuer(X509Certificate cert) throws IOException {
        return null;
    }
}
