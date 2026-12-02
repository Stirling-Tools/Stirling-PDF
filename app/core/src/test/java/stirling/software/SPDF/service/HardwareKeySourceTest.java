package stirling.software.SPDF.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.security.cert.X509Certificate;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import org.bouncycastle.asn1.x509.KeyUsage;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import stirling.software.SPDF.exception.HardwareTokenException;
import stirling.software.SPDF.model.api.security.HardwareCertificateInfo;
import stirling.software.SPDF.model.api.security.HardwareKeyDevice;
import stirling.software.SPDF.model.api.security.HardwareKeyKind;
import stirling.software.SPDF.model.api.security.Pkcs11TokenInfo;
import stirling.software.SPDF.service.keysource.KeySources;
import stirling.software.SPDF.service.pkcs11.FakePkcs11Module;
import stirling.software.SPDF.service.pkcs11.Pkcs11Module.CertificateObject;
import stirling.software.SPDF.service.pkcs11.Pkcs11Module.SlotInfo;
import stirling.software.SPDF.service.pkcs11.Pkcs11Tokens;
import stirling.software.SPDF.service.pkcs11.TestCertificates;
import stirling.software.SPDF.service.windows.SmartCardReaders;

/** The device, token and PIN-pad paths of the hardware signing service, over a fake module. */
class HardwareKeySourceTest {

    private static final String PKCS11_PROP = "stirling.pkcs11.libraries";
    private static final long INITIALIZED = 0x400L;
    private static final long READER = KeySources.CKF_REMOVABLE_DEVICE | KeySources.CKF_HW_SLOT;

    @TempDir Path tempDir;
    private String driver;
    private String previousLibraries;

    @BeforeEach
    void allowAFakeDriver() throws Exception {
        driver = Files.createFile(tempDir.resolve("opensc-pkcs11.so")).toString();
        previousLibraries = System.getProperty(PKCS11_PROP);
        System.setProperty(PKCS11_PROP, driver);
    }

    @AfterEach
    void restore() {
        if (previousLibraries == null) {
            System.clearProperty(PKCS11_PROP);
        } else {
            System.setProperty(PKCS11_PROP, previousLibraries);
        }
    }

    private static HardwareKeyStoreService service(FakePkcs11Module module, AtomicInteger opens) {
        return new HardwareKeyStoreService(
                "Client-mac",
                new Pkcs11Tokens(
                        path -> {
                            opens.incrementAndGet();
                            return module;
                        }));
    }

    @Test
    void tokensAreListedWithTheirDeviceAndPublicCertificates() throws Exception {
        X509Certificate cert =
                TestCertificates.issue("CN=Anthony Stirling", 7, false, KeyUsage.nonRepudiation);
        FakePkcs11Module module =
                new FakePkcs11Module()
                        .slot(
                                0,
                                new SlotInfo(
                                        "Yubico YubiKey OTP+FIDO+CCID 00 00",
                                        "Yubico",
                                        READER | 0x1),
                                FakePkcs11Module.token("PIV_II", "123", INITIALIZED | 0x4),
                                List.of(
                                        new CertificateObject(
                                                cert.getEncoded(), new byte[] {2}, "Sign")))
                        .slot(1, new SlotInfo("Identiv uTrust 0", "", READER), null, List.of());

        List<Pkcs11TokenInfo> tokens =
                service(module, new AtomicInteger()).listPkcs11Tokens(driver, null);

        assertEquals(2, tokens.size());
        Pkcs11TokenInfo yubikey = tokens.get(0);
        assertEquals(0, yubikey.slot());
        assertEquals(HardwareKeyKind.USB_TOKEN, yubikey.kind());
        assertEquals("Yubico YubiKey OTP+FIDO+CCID", yubikey.label());
        assertEquals("Maker", yubikey.manufacturer());
        assertEquals("Model", yubikey.model());
        assertTrue(yubikey.present());
        assertTrue(yubikey.loginRequired());
        assertFalse(yubikey.protectedAuthPath());
        HardwareCertificateInfo listed = yubikey.certificates().get(0);
        assertEquals("Sign", listed.alias());
        assertEquals(HardwareKeyStoreService.SOURCE_PKCS11, listed.source());
        assertEquals(HardwareKeyStoreService.sha256(cert), listed.sha256());
        assertEquals(HardwareKeyKind.USB_TOKEN, listed.device().kind());
        assertTrue(listed.device().present());
        assertEquals("opensc-pkcs11.so", listed.device().provider());

        Pkcs11TokenInfo emptyReader = tokens.get(1);
        assertFalse(emptyReader.present());
        assertEquals(HardwareKeyKind.SMART_CARD, emptyReader.kind());
        assertEquals("Identiv uTrust", emptyReader.label());
        assertTrue(emptyReader.certificates().isEmpty());
    }

    @Test
    void pinPadTokenIsReported() throws Exception {
        FakePkcs11Module module =
                new FakePkcs11Module()
                        .slot(
                                3,
                                new SlotInfo("PIN pad reader 0", "", READER | 0x1),
                                FakePkcs11Module.token("Card", "1", INITIALIZED | 0x4 | 0x100),
                                List.of());
        Pkcs11TokenInfo token =
                service(module, new AtomicInteger()).listPkcs11Tokens(driver, 3L).get(0);
        assertTrue(token.protectedAuthPath());
    }

    @Test
    void aModuleOffTheAllowlistIsNeverOpened() {
        AtomicInteger opens = new AtomicInteger();
        HardwareKeyStoreService service = service(new FakePkcs11Module(), opens);
        assertThrows(
                IllegalArgumentException.class,
                () -> service.listPkcs11Tokens("/usr/lib/ssh-keychain.dylib", null));
        assertThrows(
                IllegalArgumentException.class,
                () -> service.openPkcs11("/usr/lib/ssh-keychain.dylib", null, "1".toCharArray()));
        assertEquals(0, opens.get());
    }

    @Test
    void loginToAnEmptySlotIsTokenAbsentBeforeAnyPinIsSent() {
        FakePkcs11Module module =
                new FakePkcs11Module()
                        .slot(0, new SlotInfo("Reader 0", "", READER), null, List.of());
        HardwareTokenException absent =
                assertThrows(
                        HardwareTokenException.class,
                        () ->
                                service(module, new AtomicInteger())
                                        .openPkcs11(driver, null, "123456".toCharArray()));
        assertEquals(HardwareTokenException.Code.TOKEN_ABSENT, absent.code());
    }

    @Test
    void readerFactsCarryPresenceAndEvents() {
        assertEquals(
                List.of("reader:Yubico 0:card:3", "reader:Identiv 0:empty:0"),
                HardwareKeyStoreService.readerFacts(
                        List.of(
                                new SmartCardReaders.Reader("Yubico 0", true, 3),
                                new SmartCardReaders.Reader("Identiv 0", false, 0))));
    }

    @Test
    void keychainIdentitiesAreAGenericCardOrThisComputer() {
        HardwareKeyDevice token = HardwareKeyStoreService.keychainDevice(true);
        assertEquals(HardwareKeyKind.SMART_CARD, token.kind());
        assertEquals("", token.label());
        assertTrue(token.removable());
        HardwareKeyDevice local = HardwareKeyStoreService.keychainDevice(false);
        assertEquals(HardwareKeyKind.SOFTWARE, local.kind());
        assertFalse(local.removable());
        assertNull(local.manufacturer());
    }
}
