package stirling.software.SPDF.service.keysource;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.Optional;
import java.util.OptionalInt;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import stirling.software.SPDF.model.api.security.HardwareKeyDevice;
import stirling.software.SPDF.model.api.security.HardwareKeyKind;

class KeySourcesTest {

    private static final long REMOVABLE_HW =
            KeySources.CKF_REMOVABLE_DEVICE | KeySources.CKF_HW_SLOT;

    @ParameterizedTest
    @CsvSource({
        "Microsoft Software Key Storage Provider, SOFTWARE, false",
        "Microsoft Enhanced RSA and AES Cryptographic Provider, SOFTWARE, false",
        "Microsoft Strong Cryptographic Provider, SOFTWARE, false",
        "Microsoft Platform Crypto Provider, PLATFORM, false",
        "Microsoft Passport Key Storage Provider, PLATFORM, false",
        "Microsoft Smart Card Key Storage Provider, SMART_CARD, true",
        "Microsoft Base Smart Card Crypto Provider, SMART_CARD, true",
        "SafeNet Smart Card Key Storage Provider, SMART_CARD, true",
        "MICROSOFT SOFTWARE KEY STORAGE PROVIDER, SOFTWARE, false"
    })
    void windowsProvidersAreNamedByTheirDocumentedNames(
            String provider, HardwareKeyKind kind, boolean removable) {
        HardwareKeyDevice device = KeySources.windowsDevice(provider, OptionalInt.empty());
        assertEquals(kind, device.kind());
        assertEquals(removable, device.removable());
        assertEquals(provider, device.provider());
        assertNull(device.present());
        assertNull(device.manufacturer());
    }

    @Test
    void windowsHelloIsLabelledAndTpmIsNot() {
        assertEquals(
                "Windows Hello",
                KeySources.windowsDevice(
                                "Microsoft Passport Key Storage Provider", OptionalInt.empty())
                        .label());
        assertEquals(
                "",
                KeySources.windowsDevice("Microsoft Platform Crypto Provider", OptionalInt.empty())
                        .label());
    }

    @Test
    void windowsSmartCardKeysNeverNameAReader() {
        HardwareKeyDevice card =
                KeySources.windowsDevice(
                        "Microsoft Smart Card Key Storage Provider", OptionalInt.of(0x8));
        assertEquals("", card.label());
    }

    @Test
    void unknownWindowsProvidersFallBackToImplTypeFlags() {
        assertEquals(
                HardwareKeyKind.SMART_CARD,
                KeySources.windowsDevice("Acme Token KSP", OptionalInt.of(0x1 | 0x8)).kind());
        HardwareKeyDevice software = KeySources.windowsDevice("Acme Soft KSP", OptionalInt.of(0x2));
        assertEquals(HardwareKeyKind.SOFTWARE, software.kind());
        assertFalse(software.removable());
        HardwareKeyDevice fixed = KeySources.windowsDevice("Acme HSM KSP", OptionalInt.of(0x1));
        assertEquals(HardwareKeyKind.UNKNOWN, fixed.kind());
        assertFalse(fixed.removable());
        HardwareKeyDevice silent = KeySources.windowsDevice("Acme KSP", OptionalInt.empty());
        assertEquals(HardwareKeyKind.UNKNOWN, silent.kind());
        assertNull(silent.removable());
    }

    @Test
    void windowsDocumentedNameWinsOverFlags() {
        assertEquals(
                HardwareKeyKind.PLATFORM,
                KeySources.windowsDevice("Microsoft Platform Crypto Provider", OptionalInt.of(0x8))
                        .kind());
    }

    @Test
    void windowsMissingProviderNameIsUnknown() {
        HardwareKeyDevice device = KeySources.windowsDevice(null, OptionalInt.empty());
        assertEquals(HardwareKeyKind.UNKNOWN, device.kind());
        assertNull(device.provider());
    }

    @Test
    void onlyReaderNamesAPresentCardWhenExactlyOneReaderHoldsOne() {
        HardwareKeyDevice card =
                KeySources.windowsDevice(
                                "Microsoft Smart Card Key Storage Provider", OptionalInt.empty())
                        .withPresent(true);

        HardwareKeyDevice yubikey =
                KeySources.inOnlyReader(card, true, List.of("Yubico YubiKey OTP+FIDO+CCID 0"));
        assertEquals(HardwareKeyKind.USB_TOKEN, yubikey.kind());
        assertEquals("Yubico YubiKey OTP+FIDO+CCID", yubikey.label());
        assertTrue(yubikey.present());

        HardwareKeyDevice reader =
                KeySources.inOnlyReader(card, true, List.of("Identiv uTrust 3700 F CL Reader 0"));
        assertEquals(HardwareKeyKind.SMART_CARD, reader.kind());
        assertEquals("Identiv uTrust 3700 F CL Reader", reader.label());

        assertSame(card, KeySources.inOnlyReader(card, true, List.of("A 0", "B 0")));
        assertSame(card, KeySources.inOnlyReader(card, false, List.of("Identiv uTrust 0")));
        assertSame(card, KeySources.inOnlyReader(card, true, List.of()));
    }

    @Test
    void onlyReaderLeavesNonRemovableKeysAlone() {
        HardwareKeyDevice hello =
                KeySources.windowsDevice(
                        "Microsoft Passport Key Storage Provider", OptionalInt.empty());
        assertSame(hello, KeySources.inOnlyReader(hello, true, List.of("Yubico YubiKey 0")));
    }

    @Test
    void pkcs11ModuleTableDecidesFirst() {
        HardwareKeyDevice yk =
                KeySources.pkcs11Device(
                        "/usr/local/lib/libykcs11.dylib",
                        "Yubico YubiKey OTP+FIDO+CCID 00 00",
                        REMOVABLE_HW,
                        token("YubiKey PIV #12345678", "Yubico", "YubiKey YK5"),
                        true);
        assertEquals(HardwareKeyKind.USB_TOKEN, yk.kind());
        assertEquals("YubiKey PIV #12345678", yk.label());
        assertEquals("Yubico", yk.manufacturer());
        assertEquals("libykcs11.dylib", yk.provider());

        HardwareKeyDevice soft =
                KeySources.pkcs11Device(
                        "C:\\SoftHSM2\\lib\\softhsm2-x64.dll",
                        "SoftHSM slot ID 0x1",
                        0x1,
                        token("signing", "SoftHSM project", "SoftHSM v2"),
                        true);
        assertEquals(HardwareKeyKind.SOFTWARE, soft.kind());
        assertEquals("softhsm2-x64.dll", soft.provider());
        assertFalse(soft.removable());

        assertEquals(
                HardwareKeyKind.PLATFORM,
                KeySources.pkcs11Device(
                                "/usr/lib/x86_64-linux-gnu/pkcs11/libtpm2_pkcs11.so",
                                "",
                                KeySources.CKF_HW_SLOT,
                                token("tpm", "", ""),
                                true)
                        .kind());
    }

    @Test
    void pkcs11ReaderNameMarksAUsbTokenBehindAGenericModule() {
        HardwareKeyDevice device =
                KeySources.pkcs11Device(
                        "/Library/OpenSC/lib/opensc-pkcs11.so",
                        "Yubico YubiKey OTP+FIDO+CCID 00 00",
                        REMOVABLE_HW,
                        token("PIV_II", "piv_II", "PKCS#15 emulated"),
                        true);
        assertEquals(HardwareKeyKind.USB_TOKEN, device.kind());
        assertEquals("Yubico YubiKey OTP+FIDO+CCID", device.label());
        assertTrue(device.removable());
    }

    @Test
    void pkcs11TokenModelNameKeepsItsTrailingDigit() {
        HardwareKeyDevice device =
                KeySources.pkcs11Device(
                        "/usr/lib/opensc-pkcs11.so",
                        "Nitrokey Nitrokey HSM (DENK01234567) 00 00",
                        REMOVABLE_HW,
                        token("SmartCard-HSM", "www.CardContact.de", "Nitrokey HSM 2"),
                        true);
        assertEquals(HardwareKeyKind.USB_TOKEN, device.kind());
        assertEquals("Nitrokey HSM 2", device.label());
    }

    @Test
    void pkcs11RemovableWithoutANameIsAGenericSmartCardNamedByItsReader() {
        HardwareKeyDevice device =
                KeySources.pkcs11Device(
                        "/usr/lib/opensc-pkcs11.so",
                        "Identiv uTrust 3700 F CL Reader [uTrust 3700 F CL Reader] 00 00",
                        REMOVABLE_HW,
                        token("Gov ID", "Gov", "PKCS#15"),
                        true);
        assertEquals(HardwareKeyKind.SMART_CARD, device.kind());
        assertEquals("Identiv uTrust 3700 F CL Reader [uTrust 3700 F CL Reader]", device.label());
    }

    @Test
    void pkcs11FixedHardwareSlotIsUnknownAndSoftwareSlotIsSoftware() {
        assertEquals(
                HardwareKeyKind.UNKNOWN,
                KeySources.pkcs11Device(
                                "/opt/hsm/libcloudhsm.so",
                                "HSM",
                                KeySources.CKF_HW_SLOT,
                                token("partition", "", ""),
                                true)
                        .kind());
        assertEquals(
                HardwareKeyKind.SOFTWARE,
                KeySources.pkcs11Device("/opt/x/libsoft.so", "Soft", 0, token("t", "", ""), true)
                        .kind());
    }

    @Test
    void pkcs11EmptyReaderSlotStillCarriesItsReader() {
        HardwareKeyDevice empty =
                KeySources.pkcs11Device(
                        "/usr/lib/opensc-pkcs11.so",
                        "Generic Smart Card Reader 00 00",
                        REMOVABLE_HW,
                        null,
                        false);
        assertEquals(HardwareKeyKind.SMART_CARD, empty.kind());
        assertEquals("Generic Smart Card Reader", empty.label());
        assertFalse(empty.present());
        assertNull(empty.manufacturer());
    }

    @Test
    void readerLabelCutsOnlyThePcscInstanceNumber() {
        assertEquals(
                "Yubico YubiKey OTP+FIDO+CCID",
                KeySources.readerLabel("Yubico YubiKey OTP+FIDO+CCID 0"));
        assertEquals(
                "Yubico YubiKey OTP+FIDO+CCID",
                KeySources.readerLabel("Yubico YubiKey OTP+FIDO+CCID 00 00"));
        assertEquals(
                "SCR3310 v2.0 USB SC Reader",
                KeySources.readerLabel("SCR3310 v2.0 USB SC Reader 1"));
        assertEquals("uTrust 3700 F", KeySources.readerLabel("uTrust 3700 F"));
        assertEquals("", KeySources.readerLabel(null));
    }

    @Test
    void usbTokenLabelPrefersTheTokenOverTheReader() {
        assertEquals(
                Optional.of("YubiKey PIV #1"),
                KeySources.usbTokenLabel("YubiKey PIV #1", "YubiKey YK5", "Yubico YubiKey 0"));
        assertEquals(
                Optional.of("SafeNet eToken 5110"),
                KeySources.usbTokenLabel("My token", "SafeNet eToken 5110", "AKS ifdh 0"));
        assertEquals(Optional.empty(), KeySources.usbTokenLabel("PIV_II", "PKCS#15", "Reader 0"));
    }

    private static Pkcs11TokenText token(String label, String manufacturer, String model) {
        return new Pkcs11TokenText(label, manufacturer, model, "0001");
    }
}
