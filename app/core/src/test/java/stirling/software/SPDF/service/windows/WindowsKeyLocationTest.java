package stirling.software.SPDF.service.windows;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assumptions.assumeFalse;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.security.MessageDigest;
import java.security.cert.CertificateEncodingException;
import java.security.cert.X509Certificate;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.Test;

class WindowsKeyLocationTest {

    private static final byte[] DER = {0x30, 0x03, 0x02, 0x01, 0x01};

    private static X509Certificate cert() throws Exception {
        X509Certificate cert = mock(X509Certificate.class);
        when(cert.getEncoded()).thenReturn(DER);
        return cert;
    }

    @Test
    void removableKeyIsOnToken() throws Exception {
        assertTrue(WindowsKeyLocation.onToken(cert(), sha1 -> OptionalInt.of(0x8)));
        assertTrue(WindowsKeyLocation.onToken(cert(), sha1 -> OptionalInt.of(0x1 | 0x8)));
    }

    @Test
    void softwareOrFixedHardwareKeyIsOnThisDevice() throws Exception {
        assertFalse(WindowsKeyLocation.onToken(cert(), sha1 -> OptionalInt.of(0x2)));
        assertFalse(WindowsKeyLocation.onToken(cert(), sha1 -> OptionalInt.of(0x1)));
        assertFalse(WindowsKeyLocation.onToken(cert(), sha1 -> OptionalInt.of(0x1 | 0x10)));
    }

    @Test
    void implTypeWithoutLocationBitsIsUnknown() throws Exception {
        assertNull(WindowsKeyLocation.onToken(cert(), sha1 -> OptionalInt.of(0)));
        assertNull(WindowsKeyLocation.onToken(cert(), sha1 -> OptionalInt.of(0x4)));
        assertNull(WindowsKeyLocation.onToken(cert(), sha1 -> OptionalInt.of(0x10)));
    }

    @Test
    void lookupFindingNothingIsUnknown() throws Exception {
        assertNull(WindowsKeyLocation.onToken(cert(), sha1 -> OptionalInt.empty()));
    }

    @Test
    void lookupFailureIsUnknown() throws Exception {
        assertNull(
                WindowsKeyLocation.onToken(
                        cert(),
                        sha1 -> {
                            throw new IllegalStateException("NTE_BAD_KEYSET");
                        }));
        assertNull(
                WindowsKeyLocation.onToken(
                        cert(),
                        sha1 -> {
                            throw new UnsatisfiedLinkError("ncrypt.dll");
                        }));
    }

    @Test
    void missingBindingsOrCertificateAreUnknown() throws Exception {
        assertNull(WindowsKeyLocation.onToken(cert(), null));
        assertNull(WindowsKeyLocation.onToken(null, sha1 -> OptionalInt.of(0x8)));
    }

    @Test
    void unencodableCertificateIsUnknown() throws Exception {
        X509Certificate cert = mock(X509Certificate.class);
        when(cert.getEncoded()).thenThrow(new CertificateEncodingException("bad"));
        assertNull(WindowsKeyLocation.onToken(cert, sha1 -> OptionalInt.of(0x8)));
    }

    @Test
    void looksUpBySha1OfTheCertificateDer() throws Exception {
        AtomicReference<byte[]> seen = new AtomicReference<>();
        WindowsKeyLocation.onToken(
                cert(),
                sha1 -> {
                    seen.set(sha1);
                    return OptionalInt.of(0x2);
                });
        assertArrayEquals(MessageDigest.getInstance("SHA-1").digest(DER), seen.get());
        assertEquals(20, seen.get().length);
    }

    @Test
    void offWindowsIsUnknownWithoutTouchingNativeCode() throws Exception {
        assumeFalse(System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("win"));
        assertNull(WindowsCrypto.get());
        assertNull(WindowsKeyLocation.isOnToken(cert()));
    }

    @Test
    void deviceComesFromTheProviderNamedOnTheCertificate() throws Exception {
        AtomicReference<byte[]> asked = new AtomicReference<>();
        stirling.software.SPDF.model.api.security.HardwareKeyDevice device =
                WindowsKeyLocation.device(
                        cert(),
                        sha1 -> {
                            asked.set(sha1);
                            return new WindowsCrypto.KeyProvider(
                                    "Microsoft Smart Card Key Storage Provider",
                                    0,
                                    OptionalInt.empty());
                        });
        assertArrayEquals(MessageDigest.getInstance("SHA-1").digest(DER), asked.get());
        assertEquals(
                stirling.software.SPDF.model.api.security.HardwareKeyKind.SMART_CARD,
                device.kind());
        assertTrue(device.removable());
    }

    @Test
    void deviceIsNullWithoutAKeyOrOnFailure() throws Exception {
        assertNull(WindowsKeyLocation.device(cert(), sha1 -> null));
        assertNull(
                WindowsKeyLocation.device(
                        cert(),
                        sha1 -> {
                            throw new UnsatisfiedLinkError("crypt32.dll");
                        }));
        assertNull(WindowsKeyLocation.device(null, sha1 -> null));
    }

    private static final String THUMBPRINT = "0123456789abcdef0123456789abcdef01234567";

    private static String fact(WindowsCrypto.KeyLink key) {
        return WindowsKeyLocation.storeFact(new WindowsCrypto.StoreCertificate(THUMBPRINT, key));
    }

    private static WindowsCrypto.KeyLink link(String provider, String container) {
        return new WindowsCrypto.KeyLink(provider, container, 0, -1, 0);
    }

    @Test
    void associatingAKeyWithAStoredCertificateChangesItsFact() {
        String withoutKey = fact(null);
        String withKey = fact(link("Microsoft Software Key Storage Provider", "container-1"));
        assertTrue(withoutKey.startsWith(THUMBPRINT));
        assertTrue(withKey.startsWith(THUMBPRINT));
        assertNotEquals(withoutKey, withKey);
    }

    @Test
    void anyChangeToTheLinkedKeyChangesTheFact() {
        String base = fact(link("Provider", "container-1"));
        assertEquals(base, fact(link("Provider", "container-1")));
        assertNotEquals(base, fact(link("Provider", "container-2")));
        assertNotEquals(base, fact(link("Other Provider", "container-1")));
        assertNotEquals(base, fact(new WindowsCrypto.KeyLink("Provider", "container-1", 1, 2, 0)));
        assertNotEquals(
                base, fact(new WindowsCrypto.KeyLink("Provider", "container-1", 0, -1, 0x20)));
    }

    @Test
    void aColonInANameDoesNotMoveTheBoundaryBetweenProviderAndContainer() {
        assertNotEquals(fact(link("a:b", "c")), fact(link("a", "b:c")));
    }

    @Test
    void unsetNamesStillGiveAFact() {
        assertTrue(fact(link(null, null)).startsWith(THUMBPRINT));
        assertNotEquals(fact(null), fact(link(null, null)));
    }

    @Test
    void storeFactsHasOneFactPerCertificate() {
        List<WindowsCrypto.StoreCertificate> store =
                List.of(
                        new WindowsCrypto.StoreCertificate("aa", null),
                        new WindowsCrypto.StoreCertificate("bb", link("Provider", "c")));
        assertEquals(
                Optional.of(
                        List.of(
                                WindowsKeyLocation.storeFact(store.get(0)),
                                WindowsKeyLocation.storeFact(store.get(1)))),
                WindowsKeyLocation.storeFacts(() -> store));
    }

    @Test
    void storeFactsIsEmptyWhenTheStoreCannotBeRead() {
        assertEquals(
                Optional.empty(),
                WindowsKeyLocation.storeFacts(
                        () -> {
                            throw new IllegalStateException("store did not open");
                        }));
    }
}
