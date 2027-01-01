package stirling.software.proprietary.integration.purview.protection;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Set;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.proprietary.connectedaccount.AccountReconnectRequiredException;
import stirling.software.proprietary.connectedaccount.CloudProvider;
import stirling.software.proprietary.connectedaccount.ConnectedAccount;
import stirling.software.proprietary.connectedaccount.ConnectedAccountService;
import stirling.software.proprietary.security.model.User;

import tools.jackson.databind.ObjectMapper;

@Slf4j
@RestController
@ConditionalOnRightsManagement
@RequestMapping("/api/v1/rights-management")
@RequiredArgsConstructor
@Tag(
        name = "Microsoft Purview protection",
        description = "Open and edit PDFs encrypted by Microsoft Purview sensitivity labels")
public class RightsManagementController {

    public static final String PROTECTION_HEADER = "X-Stirling-Protection";
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Set<String> USAGE_RIGHTS =
            Set.of(
                    "VIEW",
                    "EDIT",
                    "DOCEDIT",
                    "PRINT",
                    "EXTRACT",
                    "EXPORT",
                    "COMMENT",
                    "FORWARD",
                    "REPLY",
                    "REPLYALL",
                    "OBJMODEL",
                    "VIEWRIGHTSDATA",
                    "EDITRIGHTSDATA",
                    "AUDITEDEXTRACT",
                    "OWNER");

    private final RightsManagementService service;
    private final ConnectedAccountService accounts;
    private final TempFileManager tempFiles;

    public record StatusResponse(
            boolean enabled, boolean available, List<AccountOption> accounts) {}

    public record AccountOption(long id, String email, String status) {}

    public record ErrorResponse(String code, String message, String owner) {}

    @GetMapping("/status")
    @Operation(summary = "Whether this server can open Purview protected PDFs for the caller")
    public StatusResponse status(@AuthenticationPrincipal User user) {
        List<AccountOption> options =
                microsoftAccounts(user).stream()
                        .map(
                                account ->
                                        new AccountOption(
                                                account.getId(),
                                                account.getEmail(),
                                                account.getStatus()))
                        .toList();
        return new StatusResponse(service.enabled(), service.available(), options);
    }

    @PostMapping(value = "/inspect", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(summary = "Read the label and the caller's rights on a Purview protected PDF")
    public ProtectionInfo inspect(
            @AuthenticationPrincipal User user,
            @RequestPart("fileInput") MultipartFile file,
            @RequestParam(required = false) Long accountId)
            throws IOException {
        ConnectedAccount account = account(user, accountId);
        try (TempFile input = protectedCopy(file)) {
            return service.inspect(account, input.getPath());
        }
    }

    @PostMapping(value = "/open", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(
            summary = "Decrypt a Purview protected PDF for viewing",
            description =
                    "Requires the VIEW right. The caller's rights are returned base64url JSON in"
                            + " the X-Stirling-Protection header.")
    public ResponseEntity<byte[]> open(
            @AuthenticationPrincipal User user,
            @RequestPart("fileInput") MultipartFile file,
            @RequestParam(required = false) Long accountId)
            throws IOException {
        ConnectedAccount account = account(user, accountId);
        try (TempFile input = protectedCopy(file)) {
            RightsManagementService.Opened opened = service.open(account, input.getPath());
            return pdfResponse()
                    .header(PROTECTION_HEADER, encode(opened.protection()))
                    .header(HttpHeaders.ACCESS_CONTROL_EXPOSE_HEADERS, PROTECTION_HEADER)
                    .body(opened.pdf());
        }
    }

    @PostMapping(value = "/protect", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(
            summary =
                    "Protect a PDF with the label and permissions of a Purview protected original",
            description = "Requires the EDIT right on the original.")
    public ResponseEntity<byte[]> protect(
            @AuthenticationPrincipal User user,
            @RequestPart("original") MultipartFile original,
            @RequestPart("fileInput") MultipartFile file,
            @RequestParam(required = false) Long accountId)
            throws IOException {
        ConnectedAccount account = account(user, accountId);
        try (TempFile originalCopy = protectedCopy(original);
                TempFile derived = plainCopy(file)) {
            return pdfResponse()
                    .body(service.protectLike(account, originalCopy.getPath(), derived.getPath()));
        }
    }

    @GetMapping("/labels")
    @Operation(summary = "Sensitivity labels the caller's Microsoft account may apply")
    public List<ProtectionInfo.Label> labels(
            @AuthenticationPrincipal User user, @RequestParam(required = false) Long accountId)
            throws IOException {
        return service.labels(account(user, accountId));
    }

    @PostMapping(value = "/apply-label", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(
            summary = "Apply a sensitivity label, including any encryption it requires",
            description = "Runs as the caller's connected Microsoft account.")
    public ResponseEntity<byte[]> applyLabel(
            @AuthenticationPrincipal User user,
            @RequestPart("fileInput") MultipartFile file,
            @RequestParam String labelId,
            @RequestParam(required = false) Long accountId)
            throws IOException {
        ConnectedAccount account = account(user, accountId);
        try (TempFile input = plainCopy(file)) {
            return pdfResponse().body(service.applyLabel(account, input.getPath(), labelId));
        }
    }

    @PostMapping(value = "/protect-for-users", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(
            summary = "Encrypt a PDF so only the named people get the named rights",
            description =
                    "grants is 'user@a.com,user@b.com=VIEW,PRINT;user@c.com=EDIT', using the"
                            + " Rights Management usage rights. The caller becomes the owner.")
    public ResponseEntity<byte[]> protectForUsers(
            @AuthenticationPrincipal User user,
            @RequestPart("fileInput") MultipartFile file,
            @RequestParam String grants,
            @RequestParam(required = false) Long accountId)
            throws IOException {
        String normalizedGrants = normalizeGrants(grants);
        ConnectedAccount account = account(user, accountId);
        try (TempFile input = plainCopy(file)) {
            return pdfResponse()
                    .body(service.protectForUsers(account, input.getPath(), normalizedGrants));
        }
    }

    @ExceptionHandler(RightsManagementException.class)
    public ResponseEntity<ErrorResponse> rightsError(RightsManagementException e) {
        HttpStatus status =
                switch (e.getCode()) {
                    case RightsManagementException.NO_PERMISSIONS,
                            RightsManagementException.ACCESS_DENIED ->
                            HttpStatus.FORBIDDEN;
                    case RightsManagementException.SIGN_IN_REQUIRED,
                            RightsManagementException.CONSENT_DENIED ->
                            HttpStatus.CONFLICT;
                    case RightsManagementException.NOT_PROTECTED,
                            RightsManagementException.ALREADY_PROTECTED,
                            RightsManagementException.BAD_INPUT,
                            RightsManagementException.NOT_SUPPORTED ->
                            HttpStatus.UNPROCESSABLE_CONTENT;
                    case RightsManagementException.UNAVAILABLE,
                            RightsManagementException.SERVICE_DISABLED,
                            RightsManagementException.KEY_UNAVAILABLE ->
                            HttpStatus.SERVICE_UNAVAILABLE;
                    case RightsManagementException.NETWORK -> HttpStatus.BAD_GATEWAY;
                    default -> HttpStatus.INTERNAL_SERVER_ERROR;
                };
        if (status == HttpStatus.INTERNAL_SERVER_ERROR
                || RightsManagementException.ACCESS_DENIED.equals(e.getCode())) {
            log.warn("Purview protection failed: {} {}", e.getCode(), e.getMessage());
        }
        return ResponseEntity.status(status)
                .body(new ErrorResponse(e.getCode(), e.getMessage(), e.getOwner()));
    }

    @ExceptionHandler(AccountReconnectRequiredException.class)
    public ResponseEntity<ErrorResponse> reconnect(AccountReconnectRequiredException e) {
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(
                        new ErrorResponse(
                                RightsManagementException.SIGN_IN_REQUIRED, e.getMessage(), null));
    }

    private List<ConnectedAccount> microsoftAccounts(User user) {
        requireUser(user);
        return accounts.list(user, CloudProvider.MICROSOFT);
    }

    private ConnectedAccount account(User user, Long accountId) {
        if (accountId != null) {
            requireUser(user);
            return accounts.findOwned(user, accountId, CloudProvider.MICROSOFT)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        }
        List<ConnectedAccount> microsoft = microsoftAccounts(user);
        if (microsoft.size() == 1) {
            return microsoft.getFirst();
        }
        throw new RightsManagementException(
                RightsManagementException.SIGN_IN_REQUIRED,
                microsoft.isEmpty()
                        ? "Connect your Microsoft account to open Purview protected PDFs"
                        : "Choose which connected Microsoft account to open this PDF with");
    }

    private TempFile protectedCopy(MultipartFile file) throws IOException {
        return checkedCopy(
                file,
                true,
                RightsManagementException.NOT_PROTECTED,
                "This PDF is not protected by Microsoft Purview");
    }

    private TempFile plainCopy(MultipartFile file) throws IOException {
        return checkedCopy(
                file,
                false,
                RightsManagementException.ALREADY_PROTECTED,
                "This PDF is already protected by Microsoft Purview");
    }

    private TempFile checkedCopy(
            MultipartFile file,
            boolean mustBeProtected,
            String wrongProtectionCode,
            String wrongProtectionMessage)
            throws IOException {
        TempFile copy = tempFiles.createManagedTempFile(".pdf");
        try {
            file.transferTo(copy.getPath());
            ProtectedPdfDetector.Protection protection;
            try {
                protection = ProtectedPdfDetector.protectionOf(copy.getPath());
            } catch (IOException e) {
                throw new RightsManagementException(
                        RightsManagementException.BAD_INPUT, "This file is not a readable PDF");
            }
            if (protection == ProtectedPdfDetector.Protection.PASSWORD) {
                throw new RightsManagementException(
                        RightsManagementException.BAD_INPUT,
                        "This PDF is password-protected. Remove the password first.");
            }
            if ((protection == ProtectedPdfDetector.Protection.PURVIEW) != mustBeProtected) {
                throw new RightsManagementException(wrongProtectionCode, wrongProtectionMessage);
            }
            return copy;
        } catch (IOException | RuntimeException e) {
            copy.close();
            throw e;
        }
    }

    private static ResponseEntity.BodyBuilder pdfResponse() {
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_PDF)
                .header(HttpHeaders.CACHE_CONTROL, "no-store");
    }

    static String normalizeGrants(String grants) {
        if (grants == null || !grants.matches("[^;=]+=[A-Za-z,]+(;[^;=]+=[A-Za-z,]+)*")) {
            throw new RightsManagementException(
                    RightsManagementException.BAD_INPUT,
                    "grants must look like user@example.com=VIEW,PRINT");
        }
        List<String> normalized = new ArrayList<>();
        for (String grant : grants.split(";")) {
            int equals = grant.indexOf('=');
            List<String> rights = new ArrayList<>();
            for (String right : grant.substring(equals + 1).split(",")) {
                String upper = right.trim().toUpperCase(Locale.ROOT);
                if (!USAGE_RIGHTS.contains(upper)) {
                    throw new RightsManagementException(
                            RightsManagementException.BAD_INPUT,
                            "Unknown usage right '" + right.trim() + "'");
                }
                rights.add(upper);
            }
            if (rights.isEmpty()) {
                throw new RightsManagementException(
                        RightsManagementException.BAD_INPUT,
                        "Give " + grant.substring(0, equals).trim() + " at least one usage right");
            }
            normalized.add(grant.substring(0, equals).trim() + "=" + String.join(",", rights));
        }
        return String.join(";", normalized);
    }

    private static String encode(ProtectionInfo protection) {
        return Base64.getUrlEncoder()
                .withoutPadding()
                .encodeToString(
                        JSON.writeValueAsString(protection).getBytes(StandardCharsets.UTF_8));
    }

    private static void requireUser(User user) {
        if (user == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
    }
}
