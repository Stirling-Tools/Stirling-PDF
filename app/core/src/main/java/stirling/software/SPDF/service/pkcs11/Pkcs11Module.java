package stirling.software.SPDF.service.pkcs11;

import java.util.List;

import stirling.software.SPDF.service.keysource.Pkcs11TokenText;

/**
 * The PIN-free reads of one initialised PKCS#11 module: slots, slot and token info, and public
 * certificate objects. Implementations never log in and never call {@code C_Finalize}, which would
 * pull the module out from under the SunPKCS11 provider signing with it.
 */
public interface Pkcs11Module {

    long[] slots(boolean withTokenOnly) throws Exception;

    SlotInfo slotInfo(long slot) throws Exception;

    TokenInfo tokenInfo(long slot) throws Exception;

    /** Certificate objects a session without login can see. Private ones stay hidden. */
    List<CertificateObject> publicCertificates(long slot) throws Exception;

    record SlotInfo(String description, String manufacturer, long flags) {}

    record TokenInfo(Pkcs11TokenText text, long flags) {}

    /**
     * @param id {@code CKA_ID}, null when the object has none
     * @param label {@code CKA_LABEL}, null when the object has none
     */
    record CertificateObject(byte[] der, byte[] id, String label) {}
}
