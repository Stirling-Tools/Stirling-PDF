package stirling.software.SPDF.service.pkcs11;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.security.cert.X509Certificate;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import org.bouncycastle.asn1.x509.KeyUsage;
import org.junit.jupiter.api.Test;

import stirling.software.SPDF.service.keysource.KeySources;
import stirling.software.SPDF.service.pkcs11.Pkcs11Module.CertificateObject;
import stirling.software.SPDF.service.pkcs11.Pkcs11Module.SlotInfo;

class Pkcs11TokensTest {

    private static final long INITIALIZED = 0x400L;
    private static final long READER = KeySources.CKF_REMOVABLE_DEVICE | KeySources.CKF_HW_SLOT;
    private static final String PATH = "/opt/test/libtoken.so";

    private static CertificateObject object(X509Certificate cert, String id, String label)
            throws Exception {
        return new CertificateObject(cert.getEncoded(), id == null ? null : id.getBytes(), label);
    }

    @Test
    void listsInitialisedTokensAndEmptyReadersWithTheirSigningCertificates() throws Exception {
        X509Certificate signing =
                TestCertificates.issue("CN=Anthony", 1, false, KeyUsage.digitalSignature);
        X509Certificate encryption =
                TestCertificates.issue("CN=Anthony", 2, false, KeyUsage.keyEncipherment);
        X509Certificate ca = TestCertificates.issue("CN=Chain CA", 3, true, 0);
        X509Certificate unpaired = TestCertificates.issue("CN=No ID", 4, false, 0);
        FakePkcs11Module module =
                new FakePkcs11Module()
                        .slot(
                                0,
                                new SlotInfo("Reader A 00 00", "Acme", READER | 0x1),
                                FakePkcs11Module.token("Card", "S1", INITIALIZED),
                                List.of(
                                        object(signing, "01", "Signature"),
                                        object(encryption, "02", "Encryption"),
                                        object(ca, "03", "CA"),
                                        object(unpaired, null, "Lonely")))
                        .slot(1, new SlotInfo("Reader B 00 00", "Acme", READER), null, List.of())
                        .slot(
                                2,
                                new SlotInfo("Soft slot", "", 0x1),
                                FakePkcs11Module.token("", "S2", 0),
                                List.of())
                        .slot(
                                3,
                                new SlotInfo("Fixed", "", KeySources.CKF_HW_SLOT),
                                null,
                                List.of());

        List<Pkcs11Tokens.Slot> slots =
                new Pkcs11Tokens(path -> module).slots(PATH, null, Pkcs11TokensTest::canSign);

        assertEquals(2, slots.size());
        Pkcs11Tokens.Slot card = slots.get(0);
        assertTrue(card.present());
        assertEquals(1, card.certificates().size());
        assertEquals("Signature", card.certificates().get(0).alias());
        assertEquals(signing, card.certificates().get(0).certificate());
        Pkcs11Tokens.Slot emptyReader = slots.get(1);
        assertFalse(emptyReader.present());
        assertEquals(1, emptyReader.id());
        assertTrue(emptyReader.certificates().isEmpty());
    }

    @Test
    void certificatesSharingALabelGetTheKeystoresLongAlias() throws Exception {
        X509Certificate first = TestCertificates.issue("CN=One", 10, false, 0);
        X509Certificate second = TestCertificates.issue("CN=Two", 11, false, 0);
        FakePkcs11Module module =
                new FakePkcs11Module()
                        .slot(
                                5,
                                new SlotInfo("Reader", "", READER | 0x1),
                                FakePkcs11Module.token("Card", "S", INITIALIZED),
                                List.of(object(first, "a", "Cert"), object(second, "b", "Cert")));

        List<String> aliases =
                new Pkcs11Tokens(path -> module)
                        .slots(PATH, 5L, c -> true).get(0).certificates().stream()
                                .map(Pkcs11Tokens.SigningCertificate::alias)
                                .toList();

        assertEquals(List.of("Cert/cn=test ca/10", "Cert/cn=test ca/11"), aliases);
    }

    @Test
    void slotStateDefaultsToTheOnlySlotHoldingAToken() throws Exception {
        FakePkcs11Module module =
                new FakePkcs11Module()
                        .slot(7, new SlotInfo("Built-in reader", "", READER), null, List.of())
                        .slot(
                                8,
                                new SlotInfo("Yubico YubiKey", "", READER | 0x1),
                                FakePkcs11Module.token("Card", "S", INITIALIZED | 0x100),
                                List.of());
        Pkcs11Tokens tokens = new Pkcs11Tokens(path -> module);

        Pkcs11Tokens.SlotState only = tokens.slotState(PATH, null).orElseThrow();
        assertEquals(8, only.id());
        assertEquals(INITIALIZED | 0x100, only.flags());

        Pkcs11Tokens.SlotState asked = tokens.slotState(PATH, 7L).orElseThrow();
        assertNull(asked.token());
        assertEquals(0L, asked.flags());
    }

    @Test
    void slotStateWithSeveralTokensOrNoneIsTheFirstListedSlotLikeSunPkcs11() throws Exception {
        FakePkcs11Module none =
                new FakePkcs11Module()
                        .slot(4, new SlotInfo("A", "", READER), null, List.of())
                        .slot(5, new SlotInfo("B", "", READER), null, List.of());
        assertEquals(4, new Pkcs11Tokens(path -> none).slotState(PATH, null).orElseThrow().id());

        FakePkcs11Module two =
                new FakePkcs11Module()
                        .slot(
                                4,
                                new SlotInfo("A", "", READER | 0x1),
                                FakePkcs11Module.token("One", "1", INITIALIZED),
                                List.of())
                        .slot(
                                5,
                                new SlotInfo("B", "", READER | 0x1),
                                FakePkcs11Module.token("Two", "2", INITIALIZED),
                                List.of());
        assertEquals(4, new Pkcs11Tokens(path -> two).slotState(PATH, null).orElseThrow().id());
    }

    @Test
    void slotStateIsEmptyForAModuleWithoutSlots() throws Exception {
        assertTrue(
                new Pkcs11Tokens(path -> new FakePkcs11Module()).slotState(PATH, null).isEmpty());
    }

    @Test
    void presenceReadsOnlyModulesAlreadyOpenedAndOpensEachOnce() throws Exception {
        AtomicInteger opens = new AtomicInteger();
        FakePkcs11Module module =
                new FakePkcs11Module()
                        .slot(
                                0,
                                new SlotInfo("Reader", "", READER | 0x1),
                                FakePkcs11Module.token("Card", "S1", INITIALIZED),
                                List.of());
        Pkcs11Tokens tokens =
                new Pkcs11Tokens(
                        path -> {
                            opens.incrementAndGet();
                            return module;
                        });

        assertTrue(tokens.presenceFacts().isEmpty());
        assertEquals(0, opens.get());

        tokens.slots(PATH, null, c -> true);
        tokens.slotState(PATH, null);
        assertEquals(1, opens.get());
        List<String> present = tokens.presenceFacts();
        assertEquals(List.of("p11:" + PATH + ":0:S1:Card"), present);

        module.remove(0);
        assertTrue(tokens.presenceFacts().isEmpty());
        assertEquals(1, opens.get());
    }

    @Test
    void aModuleThatStopsAnsweringIsAFactNotAFailure() throws Exception {
        Pkcs11Module broken =
                new FakePkcs11Module() {
                    @Override
                    public long[] slots(boolean withTokenOnly) {
                        if (withTokenOnly) {
                            throw new IllegalStateException("CKR_DEVICE_ERROR");
                        }
                        return new long[0];
                    }
                };
        Pkcs11Tokens tokens = new Pkcs11Tokens(path -> broken);
        tokens.slots(PATH, null, c -> true);
        assertEquals(List.of("p11:" + PATH + ":unreadable"), tokens.presenceFacts());
    }

    @Test
    void aFailedCertificateReadFailsTheListingRatherThanListingNone() {
        Exception deviceError = new Exception("CKR_DEVICE_ERROR");
        FakePkcs11Module module =
                new FakePkcs11Module() {
                    @Override
                    public List<CertificateObject> publicCertificates(long slot) throws Exception {
                        throw deviceError;
                    }
                }.slot(
                        0,
                        new SlotInfo("Reader A 00 00", "Acme", READER | 0x1),
                        FakePkcs11Module.token("Card", "S1", INITIALIZED),
                        List.of());
        assertSame(
                deviceError,
                assertThrows(
                        Exception.class,
                        () ->
                                new Pkcs11Tokens(path -> module)
                                        .slots(PATH, null, Pkcs11TokensTest::canSign)));
    }

    private static boolean canSign(X509Certificate cert) {
        boolean[] usage = cert.getKeyUsage();
        return usage == null || usage[0] || usage[1];
    }
}
