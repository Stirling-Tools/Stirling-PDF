package stirling.software.SPDF.controller.api.security;

import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;

import jakarta.servlet.http.HttpServletRequest;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.model.api.security.HardwareCertificateInfo;
import stirling.software.SPDF.model.api.security.HardwarePresence;
import stirling.software.SPDF.model.api.security.HardwareSigningCapabilities;
import stirling.software.SPDF.model.api.security.Pkcs11CertificatesRequest;
import stirling.software.SPDF.model.api.security.Pkcs11TokenInfo;
import stirling.software.SPDF.model.api.security.Pkcs11TokensRequest;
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

    @PostMapping("/pkcs11-tokens")
    @Operation(
            summary = "List PKCS#11 tokens without a PIN",
            description =
                    "Reads each slot of an allowlisted PKCS#11 driver: the token's label, maker,"
                            + " whether its reader has a PIN pad, and its public signing"
                            + " certificates. Never logs in. 400 when the driver is not allowed or"
                            + " this runtime cannot read tokens before login. Desktop-only,"
                            + " loopback-only.")
    public ResponseEntity<List<Pkcs11TokenInfo>> getPkcs11Tokens(
            HttpServletRequest request, @RequestBody Pkcs11TokensRequest body) throws Exception {
        hardwareKeyStoreService.assertLocalDesktop(request);
        return ResponseEntity.ok(
                hardwareKeyStoreService.listPkcs11Tokens(body.libraryPath(), body.slot()));
    }

    @GetMapping("/presence")
    @Operation(
            summary = "Revision of connected keys",
            description =
                    "An opaque revision that changes when a card reader, card, token or OS store"
                            + " certificate comes or goes. Cheap enough to poll: never opens a key"
                            + " store or loads a driver. 503 when this platform's store cannot be"
                            + " watched, so clients re-list instead. Desktop-only, loopback-only.")
    public ResponseEntity<HardwarePresence> getPresence(HttpServletRequest request) {
        hardwareKeyStoreService.assertLocalDesktop(request);
        return hardwareKeyStoreService
                .presence()
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).build());
    }

    @PostMapping("/pkcs11-certificates")
    @Operation(
            summary = "List PKCS#11 token signing certificates",
            description =
                    "Logs into a PKCS#11 token with the supplied PIN and enumerates its signing"
                            + " certificates. The PIN is used only for this call, and ignored for a"
                            + " reader with its own PIN pad. A failed login answers 400 with a"
                            + " code: PIN_INCORRECT, PIN_COUNT_LOW, PIN_FINAL_TRY, PIN_LOCKED or"
                            + " TOKEN_ABSENT. Desktop-only, loopback-only.")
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
}
