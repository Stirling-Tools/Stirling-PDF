package stirling.software.SPDF.model.api.security;

/**
 * The physical holder of a signing key, as far as the backend can tell without touching the key.
 * Every field past {@code kind} is a hint for display, never a reason to hide a certificate.
 *
 * @param label for {@code smart-card} the reader name, for {@code usb-token} the product name the
 *     device reported, otherwise a name the platform gives ("Windows Hello"); empty when unknown,
 *     never guessed
 * @param manufacturer as the device reports it; null when it does not
 * @param removable null when the source cannot tell
 * @param present false when the certificate is known but its device is not connected; null when the
 *     source cannot tell
 * @param provider raw evidence for diagnostics: the Windows key storage provider name or the
 *     PKCS#11 module file name
 */
public record HardwareKeyDevice(
        HardwareKeyKind kind,
        String label,
        String manufacturer,
        Boolean removable,
        Boolean present,
        String provider) {

    public HardwareKeyDevice withPresent(Boolean nowPresent) {
        return new HardwareKeyDevice(kind, label, manufacturer, removable, nowPresent, provider);
    }

    public HardwareKeyDevice withLabel(String newLabel) {
        return new HardwareKeyDevice(kind, newLabel, manufacturer, removable, present, provider);
    }
}
