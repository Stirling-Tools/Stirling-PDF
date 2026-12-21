package stirling.software.SPDF.pdf.signature;

/**
 * A certificate in the signature's chain is revoked, so no signature level is valid. Unlike missing
 * validation data, an automatic level must not fall back from this.
 */
public class RevokedCertificateException extends IllegalArgumentException {

    public RevokedCertificateException(String message) {
        super(message);
    }
}
