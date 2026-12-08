package stirling.software.saas.usage;

import stirling.software.proprietary.data.ReadOnlyTransactional;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.annotation.security.RolesAllowed;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Optional;

import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.security.Authentication;
import jakarta.transaction.Transactional;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.proprietary.audit.AuditLevel;
import stirling.software.proprietary.config.AuditConfigurationProperties;
import stirling.software.proprietary.model.api.usage.FleetUsageStats;
import stirling.software.proprietary.repository.PersistentAuditEventRepository;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.repository.TeamMembershipRepository;
import stirling.software.saas.security.UserTeamResolver;
import stirling.software.saas.util.AuthenticationUtils;

/**
 * SaaS counterpart to {@code FleetUsageController}: the same "Free PDF Editors" figures, scoped to
 * the caller's team (one SaaS backend serves many tenants, so the self-hosted server-wide variant
 * is disabled here via {@code @Profile("!saas")}).
 *
 * <ul>
 *   <li>editorsDeployed — number of team members ({@code team_memberships}), not seat limits;
 *   <li>activeThisMonth — distinct members with a free-UI document operation in the last 30 days,
 *       clamped to a subset of deployed;
 *   <li>pdfsProcessed — the team's free-UI PDF/file operations in the last 30 days of retained
 *       history.
 * </ul>
 *
 * <p>Team resolution + membership mirror {@code PaygWalletController}. Audit-derived figures are
 * null (rendered "N/A") when document recording is disabled or below BASIC.
 */
@Slf4j

@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/usage")
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@RequiredArgsConstructor
public class SaasFleetUsageController {

    private static final List<String> PDF_TYPES = List.of("PDF_PROCESS", "FILE_OPERATION");

    private final UserRepository userRepository;
    private final TeamMembershipRepository memberRepo;
    private final UserTeamResolver userTeamResolver;
    private final PersistentAuditEventRepository auditRepository;
    private final AuditConfigurationProperties auditConfig;

    @GET
    @Path("/fleet-stats")
    @RolesAllowed({"**"})
    @ReadOnlyTransactional
    public ResponseEntity<FleetUsageStats> fleetStats() {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        User user;
        try {
            user = AuthenticationUtils.getCurrentUser(auth, userRepository);
        } catch (SecurityException e) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }

        Optional<Long> resolvedTeam = userTeamResolver.teamId(user);
        if (resolvedTeam.isEmpty()) {
            // Authenticated caller without a team — shouldn't happen post-migration; report an
            // empty fleet rather than 500.
            return ResponseEntity.ok(new FleetUsageStats(0L, null, null));
        }
        Long teamId = resolvedTeam.get();

        List<String> members =
                memberRepo.findByTeamId(teamId).stream()
                        .map(m -> m.getUser().getUsername())
                        .toList();
        Long deployed = (long) members.size();

        // Guard the empty IN-list (invalid JPQL) as well as the audit-level gate.
        boolean auditOn = !members.isEmpty() && auditConfig.isLevelEnabled(AuditLevel.BASIC);
        Instant since = Instant.now().minus(30, ChronoUnit.DAYS);
        Long active =
                auditOn
                        ? auditRepository
                                .countDistinctPrincipalsBySourceAndTypeInAndPrincipalInAfter(
                                        "WEB", PDF_TYPES, members, since)
                        : null;
        Long pdfs =
                auditOn
                        ? auditRepository.countByTypeInAndSourceAndPrincipalInAndTimestampAfter(
                                PDF_TYPES, "WEB", members, since)
                        : null;
        if (active != null && active > deployed) {
            active = deployed; // active editors are a subset of those deployed
        }
        return ResponseEntity.ok(new FleetUsageStats(deployed, active, pdfs));
    }
}
