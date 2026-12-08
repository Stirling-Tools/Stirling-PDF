package stirling.software.proprietary.controller.api;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;

import io.quarkus.arc.properties.UnlessBuildProperty;

import jakarta.annotation.security.RolesAllowed;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.enumeration.Role;
import stirling.software.proprietary.audit.AuditLevel;
import stirling.software.proprietary.config.AuditConfigurationProperties;
import stirling.software.proprietary.model.api.usage.FleetUsageStats;
import stirling.software.proprietary.repository.PersistentAuditEventRepository;
import stirling.software.proprietary.security.database.repository.UserRepository;

/**
 * Instance-wide free-editor usage for admins on every license tier. Activity counts use the
 * document-processing events recorded without Enterprise at BASIC or above, over the last 30 days
 * of retained history. Disabled recording returns null rather than a misleading zero.
 *
 * <p>Known limitation: on a login-disabled self-hosted instance every request is anonymous, so its
 * audit origin is SYSTEM (not WEB) and it is excluded from these WEB-only counts — active/PDFs then
 * read 0 despite real usage. Historical audit rows written before the {@code source} column existed
 * carry {@code source=null} and are excluded from these counts.
 */
@Slf4j
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/usage")
@RolesAllowed({"ROLE_ADMIN"})
@RequiredArgsConstructor
// Self-hosted only: counts are server-wide. On SaaS this endpoint is owned by the team-scoped
// SaasFleetUsageController (@Profile("saas")) so one backend can't leak another tenant's usage.
@UnlessBuildProperty(name = "stirling.flavor", stringValue = "saas", enableIfMissing = true)
public class FleetUsageController {

    private static final List<String> PDF_TYPES = List.of("PDF_PROCESS", "FILE_OPERATION");

    private final PersistentAuditEventRepository auditRepository;
    private final UserRepository userRepository;
    private final AuditConfigurationProperties auditConfig;

    @GET
    @Path("/fleet-stats")
    public FleetUsageStats fleetStats() {
        // Exclude the reserved INTERNAL_API_USER row that InitialSecuritySetup creates on every
        // install, so a fresh single-admin instance reads 1 editor, not 2.
        Long deployed = userRepository.countByUsernameNot(Role.INTERNAL_API_USER.getRoleId());
        boolean auditOn = auditConfig.isLevelEnabled(AuditLevel.BASIC);
        Instant since = Instant.now().minus(30, ChronoUnit.DAYS);
        Long active =
                auditOn
                        ? auditRepository.countDistinctPrincipalsBySourceAndTypeInAfter(
                                "WEB", PDF_TYPES, since)
                        : null;
        Long pdfs =
                auditOn
                        ? auditRepository.countByTypeInAndSourceAndTimestampAfter(
                                PDF_TYPES, "WEB", since)
                        : null;
        if (active != null && deployed != null && active > deployed) {
            active = deployed; // active editors are a subset of those deployed
        }
        return new FleetUsageStats(deployed, active, pdfs);
    }
}
