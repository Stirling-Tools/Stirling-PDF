package stirling.software.SPDF.model.api.security;

import java.util.List;

/**
 * One slot of a PKCS#11 module, read without logging in. An empty reader slot is reported with
 * {@code present=false} and no certificates.
 *
 * @param slot the PKCS#11 slot ID (not its index), as a sign request's {@code pkcs11Slot} takes it
 * @param label what the UI calls the device: the reader or product name where known, else the
 *     token's own label
 * @param serial the token's own serial number, which tells two tokens with one label apart; null
 *     for an empty slot
 * @param protectedAuthPath the reader has its own PIN pad: the PIN must not be asked for or sent
 * @param loginRequired the token needs a PIN before it signs; certificates it marks private stay
 *     hidden until then, so an empty {@code certificates} list does not mean the token holds none
 * @param certificates public signing certificates, each carrying this token's device
 */
public record Pkcs11TokenInfo(
        long slot,
        String label,
        String manufacturer,
        String model,
        String serial,
        HardwareKeyKind kind,
        boolean present,
        boolean protectedAuthPath,
        boolean loginRequired,
        List<HardwareCertificateInfo> certificates) {}
