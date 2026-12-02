package stirling.software.SPDF.service.pkcs11;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import stirling.software.SPDF.service.keysource.Pkcs11TokenText;

/** An in-memory PKCS#11 module: slots are added in listing order. */
public class FakePkcs11Module implements Pkcs11Module {

    private record FakeSlot(SlotInfo info, TokenInfo token, List<CertificateObject> certificates) {}

    private final Map<Long, FakeSlot> slots = new LinkedHashMap<>();

    public FakePkcs11Module slot(
            long id, SlotInfo info, TokenInfo token, List<CertificateObject> certificates) {
        slots.put(id, new FakeSlot(info, token, certificates));
        return this;
    }

    public FakePkcs11Module remove(long id) {
        slots.remove(id);
        return this;
    }

    public static TokenInfo token(String label, String serial, long flags) {
        return new TokenInfo(new Pkcs11TokenText(label, "Maker", "Model", serial), flags);
    }

    @Override
    public long[] slots(boolean withTokenOnly) {
        List<Long> ids = new ArrayList<>();
        slots.forEach(
                (id, slot) -> {
                    if (!withTokenOnly || slot.token() != null) {
                        ids.add(id);
                    }
                });
        return ids.stream().mapToLong(Long::longValue).toArray();
    }

    @Override
    public SlotInfo slotInfo(long slot) {
        return slots.get(slot).info();
    }

    @Override
    public TokenInfo tokenInfo(long slot) throws Exception {
        TokenInfo token = slots.get(slot).token();
        if (token == null) {
            throw new Exception("CKR_TOKEN_NOT_PRESENT");
        }
        return token;
    }

    @Override
    public List<CertificateObject> publicCertificates(long slot) throws Exception {
        return slots.get(slot).certificates();
    }
}
