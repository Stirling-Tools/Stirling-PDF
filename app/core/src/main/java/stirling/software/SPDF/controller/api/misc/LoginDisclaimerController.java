package stirling.software.SPDF.controller.api.misc;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestQuery;

import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.common.annotations.api.HiddenApi;
import stirling.software.common.service.LoginAgreementService;

/**
 * Serves the login agreement / disclaimer for the frontend. Shares the /api/v1/config access rules:
 * it requires authentication when login is enabled (the modal is shown after login, never on the
 * login screen) and is permit-all in anonymous/no-login mode and in SaaS. The text is read live
 * from disk, so admin edits take effect on the next login without a restart.
 */
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/config")
@Tag(
        name = "Config",
        description =
                """
                System configuration management for deployment optimization and operational control.

                This endpoint group provides system configuration capabilities for organizations
                deploying and operating Stirling PDF in various environments.

                Common use cases:
                • Environment-specific deployment and performance tuning for varying workloads
                • Resource optimization, cost management, and infrastructure integration
                • Compliance configuration, disaster recovery, and multi-environment standardization

                Business applications:
                • Operational cost optimization, SLA compliance, and risk management
                • Vendor integration, change management, and capacity planning

                Operational scenarios:
                • System deployment, performance troubleshooting, and emergency changes
                • Planned maintenance and multi-site deployment coordination

                Target users: System administrators, DevOps engineers, and IT operations teams
                responsible for deployment configuration and system optimization.
                """)
@HiddenApi
@RequiredArgsConstructor
public class LoginDisclaimerController {

    private final LoginAgreementService loginAgreementService;

    @GET
    @Path("/login-disclaimer")
    @Operation(
            summary = "Get the login agreement/disclaimer",
            description =
                    "Returns whether the login agreement is enabled and, if so, the markdown to"
                            + " display for the requested language.")
    public LoginDisclaimerResponse getLoginDisclaimer(@RestQuery String lang) {
        boolean showInAnonymousMode = loginAgreementService.isShowInAnonymousMode();
        if (!loginAgreementService.isEnabled()) {
            return new LoginDisclaimerResponse(false, showInAnonymousMode, "", "markdown");
        }
        String content = loginAgreementService.resolveContent(lang);
        // Enabled but no resolvable text (no file for any candidate locale and no fallbackText):
        // report disabled so clients don't try to render an empty agreement.
        boolean hasContent = content != null && !content.isBlank();
        return new LoginDisclaimerResponse(
                hasContent, showInAnonymousMode, hasContent ? content : "", "markdown");
    }

    public record LoginDisclaimerResponse(
            boolean enabled, boolean showInAnonymousMode, String content, String format) {}
}
