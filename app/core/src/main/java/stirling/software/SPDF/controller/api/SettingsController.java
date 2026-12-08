package stirling.software.SPDF.controller.api;

import java.io.IOException;
import java.util.Map;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestForm;

import jakarta.validation.constraints.NotNull;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.SPDF.config.EndpointConfiguration;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.HiddenApi;
import stirling.software.common.configuration.InstallationPathConfig;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.ResponseEntity;

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/settings")
@Tag(
        name = "Settings",
        description =
                """
                User preferences and application customization for personalized workflow optimization.

                This endpoint group provides preference management capabilities for users and
                organizations to customize their document processing experience.

                Common use cases:
                • Workflow optimization, accessibility compliance, and corporate branding
                • Multi-language support, user personalization, and business system integration
                • Organizational policy compliance

                Business applications:
                • Corporate branding, productivity optimization, and accessibility compliance
                • Change management facilitation and training efficiency improvement

                Operational scenarios:
                • User onboarding, department-specific customization, and system migration
                • Multi-tenant customization and project-based configuration adjustments

                Target users: End users, department managers, and organizations focused on optimizing
                user experience and workflow efficiency through personalization.
                """)
@RequiredArgsConstructor
@HiddenApi
public class SettingsController {

    private final ApplicationProperties applicationProperties;
    private final EndpointConfiguration endpointConfiguration;

    @POST
    @Path("/update-enable-analytics")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @Operation(hidden = true)
    public ResponseEntity<Map<String, Object>> updateApiKey(@NotNull @RestForm Boolean enabled)
            throws IOException {
        if (applicationProperties.getSystem().getEnableAnalytics() != null) {
            return ResponseEntity.status(HttpStatus.ALREADY_REPORTED)
                    .body(
                            Map.of(
                                    "message",
                                    "Setting has already been set, To adjust please edit "
                                            + InstallationPathConfig.getSettingsPath()));
        }
        GeneralUtils.saveKeyToSettings("system.enableAnalytics", enabled);
        applicationProperties.getSystem().setEnableAnalytics(enabled);
        return ResponseEntity.ok(Map.of("message", "Updated"));
    }

    @GET
    @Path("/get-endpoints-status")
    @Operation(hidden = true)
    public ResponseEntity<Map<String, Boolean>> getDisabledEndpoints() {
        return ResponseEntity.ok(endpointConfiguration.getEndpointStatuses());
    }
}
