package stirling.software.SPDF.service;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.ProviderException;
import java.security.PublicKey;
import java.security.cert.X509Certificate;
import java.util.Collections;
import java.util.List;
import java.util.Optional;

import javax.security.auth.login.FailedLoginException;

import org.bouncycastle.asn1.ASN1ObjectIdentifier;
import org.bouncycastle.asn1.DEROctetString;
import org.bouncycastle.asn1.x509.CertificatePolicies;
import org.bouncycastle.asn1.x509.PolicyInformation;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import jakarta.servlet.http.HttpServletRequest;

import stirling.software.SPDF.exception.HardwareTokenException;
import stirling.software.SPDF.exception.HardwareTokenException.Code;
import stirling.software.SPDF.model.api.security.HardwareSigningCapabilities;
import stirling.software.SPDF.service.keysource.PinFailures;

/** Unit tests for the gating / allowlist logic that protects the hardware signing paths. */
class HardwareKeyStoreServiceTest {

    private static final String PKCS11_PROP = "stirling.pkcs11.libraries";

    private HardwareKeyStoreService service(String machineType) {
        return new HardwareKeyStoreService(machineType);
    }

    @Test
    void isDesktop_trueOnlyForClientMachineTypes() {
        assertTrue(service("Client-windows").isDesktop());
        assertTrue(service("Client-mac").isDesktop());
        assertTrue(service("Client-unix").isDesktop());
        assertFalse(service("Server-jar").isDesktop());
        assertFalse(service("Docker").isDesktop());
        assertFalse(service(null).isDesktop());
    }

    @Test
    void isDesktop_trueInTauriModeEvenWithoutClientMachineType() {
        // The Tauri bundle sets STIRLING_PDF_TAURI_MODE=true while machineType stays Server-jar.
        String previous = System.getProperty("STIRLING_PDF_TAURI_MODE");
        try {
            System.setProperty("STIRLING_PDF_TAURI_MODE", "true");
            assertTrue(service("Server-jar").isDesktop());
            assertTrue(service(null).isDesktop());
        } finally {
            if (previous == null) {
                System.clearProperty("STIRLING_PDF_TAURI_MODE");
            } else {
                System.setProperty("STIRLING_PDF_TAURI_MODE", previous);
            }
        }
    }

    @Test
    void capabilities_notDesktop_reportsUnavailable() {
        HardwareSigningCapabilities caps = service("Server-jar").capabilities();
        assertFalse(caps.desktop());
        assertFalse(caps.windowsStoreSupported());
        assertFalse(caps.macKeychainSupported());
        assertFalse(caps.pkcs11Supported());
        assertTrue(caps.detectedLibraries().isEmpty());
    }

    @Test
    void capabilities_desktop_reportsOsName() {
        HardwareSigningCapabilities caps = service("Client-windows").capabilities();
        assertTrue(caps.desktop());
        assertFalse(caps.osName().isBlank());
    }

    @Test
    void assertLocalDesktop_rejectsNonDesktop() {
        HttpServletRequest request = mock(HttpServletRequest.class);
        when(request.getRemoteAddr()).thenReturn("127.0.0.1");
        assertThrows(
                IllegalArgumentException.class,
                () -> service("Server-jar").assertLocalDesktop(request));
    }

    @Test
    void assertLocalDesktop_rejectsRemoteCallerEvenOnDesktop() {
        HttpServletRequest request = mock(HttpServletRequest.class);
        // 203.0.113.0/24 is TEST-NET-3 (RFC 5737) - never a real local interface address.
        when(request.getRemoteAddr()).thenReturn("203.0.113.5");
        assertThrows(
                IllegalArgumentException.class,
                () -> service("Client-windows").assertLocalDesktop(request));
    }

    @Test
    void assertLocalDesktop_allowsLoopbackOnDesktop() {
        HttpServletRequest request = mock(HttpServletRequest.class);
        when(request.getRemoteAddr()).thenReturn("127.0.0.1");
        assertDoesNotThrow(() -> service("Client-windows").assertLocalDesktop(request));
        // No servlet context (e.g. internal call) is also allowed.
        assertDoesNotThrow(() -> service("Client-windows").assertLocalDesktop(null));
    }

    @Test
    void isLocalRequest_acceptsLoopbackForms_rejectsRemote() {
        assertTrue(HardwareKeyStoreService.isLocalRequest("127.0.0.1"));
        assertTrue(HardwareKeyStoreService.isLocalRequest("::1"));
        assertTrue(HardwareKeyStoreService.isLocalRequest("0:0:0:0:0:0:0:1"));
        // IPv4-mapped IPv6 loopback - what Tomcat reports for the desktop webview.
        assertTrue(HardwareKeyStoreService.isLocalRequest("::ffff:127.0.0.1"));
        assertFalse(HardwareKeyStoreService.isLocalRequest("203.0.113.5"));
        assertFalse(HardwareKeyStoreService.isLocalRequest(null));
    }

    @Test
    void validateLibraryAllowed_blankPath_throws() {
        assertThrows(
                IllegalArgumentException.class,
                () -> service("Client-windows").validateLibraryAllowed("   "));
    }

    @Test
    void validateLibraryAllowed_unknownPath_throws() {
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        service("Client-windows")
                                .validateLibraryAllowed("/definitely/not/a/real/driver.so"));
    }

    @Test
    void validateLibraryAllowed_configuredPath_isAllowed(@TempDir Path tempDir) throws Exception {
        Path fakeDriver = Files.createFile(tempDir.resolve("fake-pkcs11.so"));
        String previous = System.getProperty(PKCS11_PROP);
        try {
            System.setProperty(PKCS11_PROP, fakeDriver.toString());
            HardwareKeyStoreService service = service("Client-windows");
            assertDoesNotThrow(() -> service.validateLibraryAllowed(fakeDriver.toString()));
            assertTrue(
                    service.detectPkcs11Libraries().stream()
                            .anyMatch(l -> l.path().equals(fakeDriver.toString())));
        } finally {
            if (previous == null) {
                System.clearProperty(PKCS11_PROP);
            } else {
                System.setProperty(PKCS11_PROP, previous);
            }
        }
    }

    @Test
    void offersCertificatesWhoseKeyUsageAllowsSigning() {
        assertTrue(HardwareKeyStoreService.canSign(withKeyUsage(null)));
        assertTrue(HardwareKeyStoreService.canSign(withKeyUsage(usage(0))));
        assertTrue(HardwareKeyStoreService.canSign(withKeyUsage(usage(1))));
    }

    @Test
    void hidesEncryptionOnlyCertificates() {
        assertFalse(HardwareKeyStoreService.canSign(withKeyUsage(usage(2))));
        assertFalse(HardwareKeyStoreService.canSign(withKeyUsage(usage(3))));
    }

    @Test
    void resolvesExactDriverPathsOnlyWhenTheFileExists(@TempDir Path dir) throws Exception {
        Path driver = Files.createFile(dir.resolve("vendor.dll"));
        assertEquals(
                driver.toString(),
                HardwareKeyStoreService.resolveCandidate(driver.toString()).orElseThrow());
        assertTrue(
                HardwareKeyStoreService.resolveCandidate(dir.resolve("missing.dll").toString())
                        .isEmpty());
    }

    @Test
    void resolvesVersionedDriverNamesToTheHighestMatchInThatFolder(@TempDir Path dir)
            throws Exception {
        Files.createFile(dir.resolve("TRUSTKEYP11_ND_v33.dll"));
        Path newest = Files.createFile(dir.resolve("TRUSTKEYP11_ND_v34.dll"));
        Files.createFile(dir.resolve("other.dll"));
        Files.createDirectory(dir.resolve("TRUSTKEYP11_dir.dll"));
        String pattern = dir + java.io.File.separator + "TRUSTKEYP11*.dll";
        assertEquals(
                newest.toString(), HardwareKeyStoreService.resolveCandidate(pattern).orElseThrow());
        assertTrue(
                HardwareKeyStoreService.resolveCandidate(
                                dir + java.io.File.separator + "nothing*.dll")
                        .isEmpty());
    }

    @Test
    void marksPivAuthenticationPolicyAsLogin() throws Exception {
        X509Certificate cert = loginCandidate(usage(0), null, "2.16.840.1.101.3.2.1.3.13");
        assertTrue(HardwareKeyStoreService.isLoginCertificate(cert));
    }

    @Test
    void marksPivICardAuthenticationAsLogin() throws Exception {
        X509Certificate byPolicy = loginCandidate(usage(0), null, "2.16.840.1.101.3.2.1.3.19");
        X509Certificate byUsage = loginCandidate(usage(0), List.of("2.16.840.1.101.3.6.8"));
        assertTrue(HardwareKeyStoreService.isLoginCertificate(byPolicy));
        assertTrue(HardwareKeyStoreService.isLoginCertificate(byUsage));
    }

    @Test
    void keepsDocumentSigningPurposeAsSigning() throws Exception {
        X509Certificate cert =
                loginCandidate(usage(0), List.of("1.3.6.1.5.5.7.3.2", "1.3.6.1.5.5.7.3.36"));
        assertFalse(HardwareKeyStoreService.isLoginCertificate(cert));
    }

    @Test
    void keepsPivSignaturePolicyAsSigning() throws Exception {
        X509Certificate cert = loginCandidate(usage(1), null, "2.16.840.1.101.3.2.1.3.7");
        assertFalse(HardwareKeyStoreService.isLoginCertificate(cert));
    }

    @Test
    void marksSmartcardLogonWithoutSigningPurposeAsLogin() throws Exception {
        X509Certificate cert =
                loginCandidate(usage(0), List.of("1.3.6.1.5.5.7.3.2", "1.3.6.1.4.1.311.20.2.2"));
        assertTrue(HardwareKeyStoreService.isLoginCertificate(cert));
    }

    @Test
    void keepsCertsWithASigningPurposeOrNonRepudiationAsSigning() throws Exception {
        assertFalse(
                HardwareKeyStoreService.isLoginCertificate(
                        loginCandidate(
                                usage(0), List.of("1.3.6.1.5.5.7.3.2", "1.3.6.1.5.5.7.3.4"))));
        assertFalse(
                HardwareKeyStoreService.isLoginCertificate(
                        loginCandidate(usage(1), List.of("1.3.6.1.5.5.7.3.2"))));
        assertFalse(HardwareKeyStoreService.isLoginCertificate(loginCandidate(null, null)));
    }

    private static X509Certificate loginCandidate(
            boolean[] keyUsage, List<String> extendedUsages, String... policies) throws Exception {
        X509Certificate cert = mock(X509Certificate.class);
        lenient().when(cert.getKeyUsage()).thenReturn(keyUsage);
        lenient().when(cert.getExtendedKeyUsage()).thenReturn(extendedUsages);
        if (policies.length > 0) {
            PolicyInformation[] info = new PolicyInformation[policies.length];
            for (int i = 0; i < policies.length; i++) {
                info[i] = new PolicyInformation(new ASN1ObjectIdentifier(policies[i]));
            }
            byte[] value = new DEROctetString(new CertificatePolicies(info)).getEncoded();
            lenient().when(cert.getExtensionValue("2.5.29.32")).thenReturn(value);
        }
        return cert;
    }

    private static boolean[] usage(int bit) {
        boolean[] keyUsage = new boolean[9];
        keyUsage[bit] = true;
        return keyUsage;
    }

    private static X509Certificate withKeyUsage(boolean[] keyUsage) {
        return withKey(keyUsage, "RSA");
    }

    private static X509Certificate withKey(boolean[] keyUsage, String algorithm) {
        X509Certificate cert = mock(X509Certificate.class);
        PublicKey key = mock(PublicKey.class);
        lenient().when(key.getAlgorithm()).thenReturn(algorithm);
        lenient().when(cert.getPublicKey()).thenReturn(key);
        when(cert.getKeyUsage()).thenReturn(keyUsage);
        return cert;
    }

    @Test
    void storeSigningRefusesABlankAlias() throws Exception {
        KeyStore ks = keyStore(List.of("only"), List.of(withKeyUsage(null)));
        for (String source :
                List.of(
                        HardwareKeyStoreService.SOURCE_WINDOWS_STORE,
                        HardwareKeyStoreService.SOURCE_MACOS_KEYCHAIN)) {
            assertThrows(
                    IllegalArgumentException.class,
                    () -> service(null).resolveSigningAlias(ks, " ", source, false, null));
        }
    }

    @Test
    void tokenSigningPicksTheOnlySigningCertificate() throws Exception {
        KeyStore ks =
                keyStore(
                        List.of("encrypt", "sign"),
                        List.of(withKeyUsage(usage(2)), withKeyUsage(usage(0))));
        assertEquals(
                "sign",
                service(null)
                        .resolveSigningAlias(
                                ks, null, HardwareKeyStoreService.SOURCE_PKCS11, false, null));
    }

    @Test
    void tokenSigningRefusesToGuessBetweenSigningCertificates() throws Exception {
        KeyStore ks =
                keyStore(List.of("a", "b"), List.of(withKeyUsage(null), withKeyUsage(usage(1))));
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        service(null)
                                .resolveSigningAlias(
                                        ks,
                                        null,
                                        HardwareKeyStoreService.SOURCE_PKCS11,
                                        false,
                                        null));
    }

    @Test
    void refusesAnAliasThatCannotSign() throws Exception {
        KeyStore ks =
                keyStore(
                        List.of("encrypt", "sign"),
                        List.of(withKeyUsage(usage(2)), withKeyUsage(usage(0))));
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        service(null)
                                .resolveSigningAlias(
                                        ks,
                                        "encrypt",
                                        HardwareKeyStoreService.SOURCE_MACOS_KEYCHAIN,
                                        false,
                                        null));
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        service(null)
                                .resolveSigningAlias(
                                        ks,
                                        "missing",
                                        HardwareKeyStoreService.SOURCE_MACOS_KEYCHAIN,
                                        false,
                                        null));
        assertEquals(
                "sign",
                service(null)
                        .resolveSigningAlias(
                                ks,
                                "sign",
                                HardwareKeyStoreService.SOURCE_MACOS_KEYCHAIN,
                                false,
                                null));
    }

    @Test
    void theKeychainOffersOnlyRsaAndEcIdentities() throws Exception {
        KeyStore ks =
                keyStore(
                        List.of("rsa", "ec", "dsa", "eddsa"),
                        List.of(
                                withKey(null, "RSA"),
                                withKey(null, "EC"),
                                withKey(null, "DSA"),
                                withKey(null, "EdDSA")));
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        service(null)
                                .resolveSigningAlias(
                                        ks,
                                        "dsa",
                                        HardwareKeyStoreService.SOURCE_MACOS_KEYCHAIN,
                                        false,
                                        null));
        assertEquals(
                "ec",
                service(null)
                        .resolveSigningAlias(
                                ks,
                                "ec",
                                HardwareKeyStoreService.SOURCE_MACOS_KEYCHAIN,
                                false,
                                null));
        assertEquals(
                "dsa",
                service(null)
                        .resolveSigningAlias(
                                ks, "dsa", HardwareKeyStoreService.SOURCE_PKCS11, false, null));
    }

    @Test
    void aKeychainIdentityThatMustBeOnATokenIsRefusedOnceItIsNot() throws Exception {
        KeyStore ks = keyStore(List.of("id"), List.of(withKeyUsage(null)));
        when(ks.getKey("id", null)).thenReturn(mock(PrivateKey.class));
        IllegalArgumentException error =
                assertThrows(
                        IllegalArgumentException.class,
                        () ->
                                service(null)
                                        .resolveSigningAlias(
                                                ks,
                                                "id",
                                                HardwareKeyStoreService.SOURCE_MACOS_KEYCHAIN,
                                                true,
                                                null));
        assertTrue(error.getMessage().contains("not connected"), error.getMessage());
        assertEquals(
                "id",
                service(null)
                        .resolveSigningAlias(
                                ks,
                                "id",
                                HardwareKeyStoreService.SOURCE_MACOS_KEYCHAIN,
                                false,
                                null));
    }

    @Test
    void tokenSigningFindsThePickedCertificateByFingerprintWhenItsAliasChangedAtLogin()
            throws Exception {
        X509Certificate picked = withEncoding(new byte[] {1});
        X509Certificate other = withEncoding(new byte[] {2});
        KeyStore ks = keyStore(List.of("id/CN=CA/1", "id/CN=CA/2"), List.of(other, picked));
        assertEquals(
                "id/CN=CA/2",
                service(null)
                        .resolveSigningAlias(
                                ks,
                                "id",
                                HardwareKeyStoreService.SOURCE_PKCS11,
                                false,
                                HardwareKeyStoreService.sha256(picked).toUpperCase()));
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        service(null)
                                .resolveSigningAlias(
                                        ks,
                                        "id",
                                        HardwareKeyStoreService.SOURCE_PKCS11,
                                        false,
                                        "00".repeat(32)));
    }

    private static X509Certificate withEncoding(byte[] der) throws Exception {
        X509Certificate cert = withKeyUsage(null);
        when(cert.getEncoded()).thenReturn(der);
        return cert;
    }

    private static KeyStore keyStore(List<String> aliases, List<X509Certificate> certs)
            throws Exception {
        KeyStore ks = mock(KeyStore.class);
        when(ks.aliases()).thenAnswer(invocation -> Collections.enumeration(aliases));
        for (int i = 0; i < aliases.size(); i++) {
            when(ks.isKeyEntry(aliases.get(i))).thenReturn(true);
            when(ks.getCertificate(aliases.get(i))).thenReturn(certs.get(i));
        }
        return ks;
    }

    @Test
    void aSlotThatVanishedBeforeProviderConfigurationIsTokenAbsent() {
        // SunPKCS11 reports C_GetSlotInfo's CKR_* only as the cause of "Initialization failed".
        IllegalArgumentException failure =
                HardwareKeyStoreService.providerConfigFailure(
                        new ProviderException(
                                "Initialization failed", new Exception("CKR_SLOT_ID_INVALID")));
        assertEquals(
                Optional.of(Code.TOKEN_ABSENT), PinFailures.classify(failure, Optional.empty()));
    }

    @Test
    void anUnrelatedProviderConfigurationFailureStaysUnclassified() {
        IllegalArgumentException failure =
                HardwareKeyStoreService.providerConfigFailure(
                        new ProviderException(
                                "Initialization failed", new IOException("dlopen failed")));
        assertEquals(Optional.empty(), PinFailures.classify(failure, Optional.empty()));
    }

    @Test
    void aRejectedLoginBecomesACodedPinFailure() {
        HardwareTokenException rejected =
                HardwareKeyStoreService.tokenProblem(
                                new IOException("load failed", new FailedLoginException()),
                                Optional.of(0L))
                        .orElseThrow();
        assertEquals(Code.PIN_INCORRECT, rejected.code());
    }

    @Test
    void aRejectedLoginOnItsFinalTrySaysSo() {
        HardwareTokenException rejected =
                HardwareKeyStoreService.tokenProblem(
                                new ProviderException("CKR_PIN_INCORRECT"),
                                Optional.of(PinFailures.CKF_USER_PIN_FINAL_TRY))
                        .orElseThrow();
        assertEquals(Code.PIN_FINAL_TRY, rejected.code());
    }

    @Test
    void aFailureUnrelatedToThePinCarriesNoCode() {
        assertTrue(
                HardwareKeyStoreService.tokenProblem(
                                new ProviderException("CKR_GENERAL_ERROR"), Optional.of(0L))
                        .isEmpty());
    }
}
