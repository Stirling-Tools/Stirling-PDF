package stirling.software.SPDF.controller.api.security;

import java.io.ByteArrayInputStream;
import java.util.List;

import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;

import jakarta.servlet.http.HttpServletRequest;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.model.api.security.HardwareCertificateInfo;
import stirling.software.SPDF.model.api.security.HardwareSigningCapabilities;
import stirling.software.SPDF.model.api.security.Pkcs11CertificatesRequest;
import stirling.software.SPDF.pdf.signature.ExternalSignature;
import stirling.software.SPDF.service.HardwareKeyStoreService;

/**
 * Lets the desktop frontend discover which hardware-backed signing options the local backend can
 * reach (Windows certificate store, macOS keychain, plugged-in USB / PKCS#11 tokens) and enumerate
 * the certificates available to sign with. Enumeration endpoints are restricted to the desktop
 * bundle, reached over loopback - see {@link HardwareKeyStoreService#assertLocalDesktop}.
 */
@RestController
@RequestMapping("/api/v1/security/cert-sign/hardware")
@RequiredArgsConstructor
@Slf4j
@Tag(name = "Security", description = "Security APIs")
public class HardwareSigningController {

    private final HardwareKeyStoreService hardwareKeyStoreService;

    @GetMapping("/capabilities")
    @Operation(
            summary = "Hardware signing capabilities",
            description =
                    "Reports whether hardware-backed signing is available on this device and which"
                            + " PKCS#11 driver libraries were detected. Returns desktop=false when"
                            + " not running as the desktop app.")
    public ResponseEntity<HardwareSigningCapabilities> getCapabilities() {
        return ResponseEntity.ok(hardwareKeyStoreService.capabilities());
    }

    @GetMapping("/windows-certificates")
    @Operation(
            summary = "List Windows certificate store signing certificates",
            description =
                    "Enumerates certificates with a usable private key from the current user's"
                            + " Windows certificate store. Desktop-only, loopback-only.")
    public ResponseEntity<List<HardwareCertificateInfo>> getWindowsCertificates(
            HttpServletRequest request) throws Exception {
        hardwareKeyStoreService.assertLocalDesktop(request);
        return ResponseEntity.ok(hardwareKeyStoreService.listWindowsCertificates());
    }

    @GetMapping("/macos-certificates")
    @Operation(
            summary = "List macOS keychain signing certificates",
            description =
                    "Enumerates signing identities in the user's keychains and on inserted smart"
                            + " cards or YubiKeys. Desktop-only, loopback-only.")
    public ResponseEntity<List<HardwareCertificateInfo>> getMacKeychainCertificates(
            HttpServletRequest request) throws Exception {
        hardwareKeyStoreService.assertLocalDesktop(request);
        return ResponseEntity.ok(hardwareKeyStoreService.listMacKeychainCertificates());
    }

    @PostMapping("/pkcs11-certificates")
    @Operation(
            summary = "List PKCS#11 token signing certificates",
            description =
                    "Logs into a PKCS#11 token with the supplied PIN and enumerates its signing"
                            + " certificates. The PIN is used only for this call. Desktop-only,"
                            + " loopback-only.")
    public ResponseEntity<List<HardwareCertificateInfo>> getPkcs11Certificates(
            HttpServletRequest request, @RequestBody Pkcs11CertificatesRequest body)
            throws Exception {
        hardwareKeyStoreService.assertLocalDesktop(request);
        char[] pin = body.pin() != null ? body.pin().toCharArray() : null;
        try {
            return ResponseEntity.ok(
                    hardwareKeyStoreService.listPkcs11Certificates(
                            body.libraryPath(), body.slot(), pin));
        } finally {
            if (pin != null) {
                java.util.Arrays.fill(pin, '\0');
            }
        }
    }

    @PostMapping(
            value = "/sign-prepared",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            produces = MediaType.APPLICATION_OCTET_STREAM_VALUE)
    @Operation(
            summary = "Sign a prepared signature with a key on this device",
            description =
                    "Signs the byte range of the newest, empty signature in a PDF prepared by a"
                            + " signing session and returns the CMS. The PDF is not changed."
                            + " Desktop-only, loopback-only.")
    public ResponseEntity<byte[]> signPrepared(
            HttpServletRequest request,
            @RequestParam("fileInput") MultipartFile fileInput,
            @RequestParam("certType") String certType,
            @RequestParam(value = "alias", required = false) String alias,
            @RequestParam(value = "password", required = false) String password,
            @RequestParam(value = "pkcs11LibraryPath", required = false) String pkcs11LibraryPath,
            @RequestParam(value = "pkcs11Slot", required = false) Integer pkcs11Slot,
            @RequestParam(value = "requireToken", required = false) Boolean requireToken,
            @RequestParam(value = "expectedCertificateSha256", required = false)
                    String expectedCertificateSha256)
            throws Exception {
        if (!HardwareKeyStoreService.isHardwareSource(certType)) {
            throw new IllegalArgumentException("certType must be a certificate on this device");
        }
        // Opening the key checks the caller is this desktop, before the upload is parsed.
        try (HardwareKeyStoreService.HardwareKey key =
                hardwareKeyStoreService.openHardwareKey(
                        certType, password, pkcs11LibraryPath, pkcs11Slot, request)) {
            byte[] content = ExternalSignature.signedContent(fileInput.getBytes());
            String resolved =
                    hardwareKeyStoreService.resolveSigningAlias(
                            key.keyStore(), alias, certType, Boolean.TRUE.equals(requireToken));
            CertSignController.CreateSignature signer =
                    new CertSignController.CreateSignature(
                            key.keyStore(), key.pin(), resolved, key.provider());
            CertSignController.requireExpectedCertificate(signer, expectedCertificateSha256);
            return ResponseEntity.ok(signer.sign(new ByteArrayInputStream(content)));
        }
    }
}
