package stirling.software.common.service;

import java.security.KeyStore;
import java.security.cert.X509Certificate;

import lombok.Builder;

/**
 * Abstraction for PDF digital signature operations. Defined in common so that proprietary services
 * can use it without creating a circular dependency on core.
 */
public interface PdfSigningService {

    /**
     * The cert-sign endpoint's stamp options; nulls take its defaults. {@code defaultSlot} stacks
     * stamps that have no box or field so several signers do not overlap.
     */
    @Builder(toBuilder = true)
    record Appearance(
            boolean showSignature,
            Integer pageIndex,
            Float x,
            Float y,
            Float width,
            Float height,
            String fieldName,
            int defaultSlot,
            String name,
            String location,
            String reason,
            String stampGraphic,
            byte[] signatureImage,
            boolean showWatermark,
            boolean showCertificateDetails,
            String timeZone,
            String signedByLabel,
            String dateLabel,
            String reasonLabel,
            String locationLabel) {}

    /** Signs {@code pdfBytes} with the keystore's key as an incremental update. */
    byte[] sign(byte[] pdfBytes, KeyStore keystore, char[] password, Appearance appearance)
            throws Exception;

    /** Throws IllegalArgumentException when {@code appearance} cannot be drawn on this PDF. */
    void checkAppearance(byte[] pdfBytes, Appearance appearance) throws Exception;

    /** Adds a stamped signature for {@code certificate} whose value a device supplies later. */
    byte[] prepareDeviceSignature(
            byte[] pdfBytes, X509Certificate certificate, Appearance appearance) throws Exception;

    /** Writes the device's CMS into a prepared signature after checking it signs for it. */
    byte[] embedDeviceSignature(byte[] prepared, byte[] cms, X509Certificate certificate)
            throws Exception;

    /** The default stamp layout; {@code pageNumber} is 0-based. */
    default byte[] signWithKeystore(
            byte[] pdfBytes,
            KeyStore keystore,
            char[] password,
            boolean showSignature,
            Integer pageNumber,
            String name,
            String location,
            String reason,
            boolean showLogo)
            throws Exception {
        return sign(
                pdfBytes,
                keystore,
                password,
                Appearance.builder()
                        .showSignature(showSignature)
                        .pageIndex(pageNumber)
                        .name(name)
                        .location(location)
                        .reason(reason)
                        .showWatermark(showLogo)
                        .build());
    }
}
