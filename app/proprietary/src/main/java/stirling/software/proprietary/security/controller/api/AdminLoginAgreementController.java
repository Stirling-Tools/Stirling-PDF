package stirling.software.proprietary.security.controller.api;

import java.io.IOException;
import java.util.Map;
import java.util.Set;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestPath;

import jakarta.annotation.security.RolesAllowed;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.PUT;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.api.HiddenApi;
import stirling.software.common.service.LoginAgreementService;
import stirling.software.common.web.ResponseEntity;

/**
 * Admin editing of the per-language login agreement markdown files
 * (customFiles/disclaimer/&lt;locale&gt;.md). The enable/visibility flags are managed through the
 * normal admin settings endpoints; only the live-edited text is handled here.
 */
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/admin/login-agreement")
@RolesAllowed({"ROLE_ADMIN"})
@RequiredArgsConstructor
@Tag(name = "Admin Settings", description = "Login agreement text management")
@HiddenApi
@Slf4j
public class AdminLoginAgreementController {

    private final LoginAgreementService loginAgreementService;

    @GET
    @Operation(summary = "List locales that currently have login agreement text")
    public Set<String> listLocales() {
        return loginAgreementService.listLocalesWithContent();
    }

    @GET
    @Path("/{locale}")
    @Operation(summary = "Read the login agreement markdown for a locale")
    public ResponseEntity<Map<String, String>> read(@RestPath String locale) {
        String content = loginAgreementService.readRawForLocale(locale);
        if (content == null) {
            return ResponseEntity.badRequest().build();
        }
        return ResponseEntity.ok(Map.of("locale", locale, "content", content));
    }

    @PUT
    @Path("/{locale}")
    @Operation(summary = "Write the login agreement markdown for a locale (blank clears it)")
    public ResponseEntity<Void> write(@RestPath String locale, DisclaimerContentRequest request) {
        try {
            loginAgreementService.writeForLocale(
                    locale, request == null ? null : request.content());
            return ResponseEntity.noContent().build();
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().build();
        } catch (IOException e) {
            log.error("Failed writing login agreement for locale {}", locale, e);
            return ResponseEntity.internalServerError().build();
        }
    }

    public record DisclaimerContentRequest(String content) {}
}
