package stirling.software.saas.usage;

import stirling.software.saas.test.TestAuth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.security.Authentication;

import stirling.software.proprietary.audit.AuditLevel;
import stirling.software.proprietary.config.AuditConfigurationProperties;
import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.model.TeamMembership;
import stirling.software.proprietary.model.api.usage.FleetUsageStats;
import stirling.software.proprietary.repository.PersistentAuditEventRepository;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.repository.TeamMembershipRepository;
import stirling.software.saas.security.UserTeamResolver;

@ExtendWith(MockitoExtension.class)
class SaasFleetUsageControllerTest {

    @Mock private UserRepository userRepository;
    @Mock private TeamMembershipRepository memberRepo;
    @Mock private PersistentAuditEventRepository auditRepository;
    @Mock private AuditConfigurationProperties auditConfig;

    private SaasFleetUsageController controller;

    @BeforeEach
    void setUp() {
        controller =
                new SaasFleetUsageController(
                        userRepository,
                        memberRepo,
                        new UserTeamResolver(memberRepo),
                        auditRepository,
                        auditConfig);
    }

    /** An Authentication whose principal is a User (AuthenticationUtils returns it directly). */
    private Authentication authFor(long userId) {
        return authFor(userId, null);
    }

    private Authentication authFor(long userId, Long teamId) {
        User user = mock(User.class);
        lenient().when(user.getId()).thenReturn(userId);
        if (teamId != null) {
            Team team = mock(Team.class);
            lenient().when(team.getId()).thenReturn(teamId);
            lenient().when(user.getTeam()).thenReturn(team);
        }
        Authentication auth = mock(Authentication.class);
        when(auth.getPrincipal()).thenReturn(user);
        return auth;
    }

    private TeamMembership memberOf(long teamId, String username) {
        // lenient: a member used only in the roster has its team.getId() stub unused, which strict
        // stubbing would otherwise flag.
        Team team = mock(Team.class);
        lenient().when(team.getId()).thenReturn(teamId);
        User u = mock(User.class);
        lenient().when(u.getUsername()).thenReturn(username);
        TeamMembership m = mock(TeamMembership.class);
        lenient().when(m.getTeam()).thenReturn(team);
        lenient().when(m.getUser()).thenReturn(u);
        return m;
    }

    @Test
    @DisplayName("figures are scoped to the caller's team members")
    void teamScopedFigures() {
        Authentication auth = authFor(1L, 42L);
        TeamMembership leader = memberOf(42L, "leader@acme.test");
        TeamMembership bob = memberOf(42L, "bob@acme.test");
        when(memberRepo.findByTeamId(42L)).thenReturn(List.of(leader, bob));
        when(auditConfig.isLevelEnabled(AuditLevel.BASIC)).thenReturn(true);
        when(auditRepository.countDistinctPrincipalsBySourceAndTypeInAndPrincipalInAfter(
                        eq("WEB"),
                        eq(List.of("PDF_PROCESS", "FILE_OPERATION")),
                        anyList(),
                        any(Instant.class)))
                .thenReturn(1L);
        when(auditRepository.countByTypeInAndSourceAndPrincipalInAndTimestampAfter(
                        anyList(), eq("WEB"), anyList(), any(Instant.class)))
                .thenReturn(88L);

        Instant earliest = Instant.now().minus(30, ChronoUnit.DAYS);
        ResponseEntity<FleetUsageStats> res = TestAuth.as(auth, () -> controller.fleetStats());
        FleetUsageStats stats = res.getBody();

        assertThat(stats).isNotNull();
        assertThat(stats.editorsDeployed()).isEqualTo(2L);
        assertThat(stats.activeThisMonth()).isEqualTo(1L);
        assertThat(stats.pdfsProcessed()).isEqualTo(88L);
        ArgumentCaptor<Instant> since = ArgumentCaptor.forClass(Instant.class);
        verify(auditRepository)
                .countByTypeInAndSourceAndPrincipalInAndTimestampAfter(
                        eq(List.of("PDF_PROCESS", "FILE_OPERATION")),
                        eq("WEB"),
                        eq(List.of("leader@acme.test", "bob@acme.test")),
                        since.capture());
        assertThat(since.getValue()).isBetween(earliest, Instant.now().minus(30, ChronoUnit.DAYS));
        verify(auditRepository)
                .countDistinctPrincipalsBySourceAndTypeInAndPrincipalInAfter(
                        "WEB",
                        List.of("PDF_PROCESS", "FILE_OPERATION"),
                        List.of("leader@acme.test", "bob@acme.test"),
                        since.getValue());
    }

    @Test
    @DisplayName("audit-derived figures are null when auditing is disabled or below BASIC")
    void auditOffYieldsNulls() {
        Authentication auth = authFor(1L, 42L);
        TeamMembership leader = memberOf(42L, "leader@acme.test");
        when(memberRepo.findByTeamId(42L)).thenReturn(List.of(leader));
        when(auditConfig.isLevelEnabled(AuditLevel.BASIC)).thenReturn(false);

        FleetUsageStats stats = TestAuth.as(auth, () -> controller.fleetStats()).getBody();

        assertThat(stats).isNotNull();
        assertThat(stats.editorsDeployed()).isEqualTo(1L);
        assertThat(stats.activeThisMonth()).isNull();
        assertThat(stats.pdfsProcessed()).isNull();
        verify(auditRepository, never())
                .countByTypeInAndSourceAndPrincipalInAndTimestampAfter(
                        anyList(), any(), anyList(), any(Instant.class));
    }

    @Test
    @DisplayName("active is clamped to deployed (a subset)")
    void activeClampedToDeployed() {
        Authentication auth = authFor(1L, 42L);
        TeamMembership leader = memberOf(42L, "leader@acme.test");
        when(memberRepo.findByTeamId(42L)).thenReturn(List.of(leader));
        when(auditConfig.isLevelEnabled(AuditLevel.BASIC)).thenReturn(true);
        when(auditRepository.countDistinctPrincipalsBySourceAndTypeInAndPrincipalInAfter(
                        eq("WEB"),
                        eq(List.of("PDF_PROCESS", "FILE_OPERATION")),
                        anyList(),
                        any(Instant.class)))
                .thenReturn(5L);
        when(auditRepository.countByTypeInAndSourceAndPrincipalInAndTimestampAfter(
                        anyList(), eq("WEB"), anyList(), any(Instant.class)))
                .thenReturn(10L);

        FleetUsageStats stats = TestAuth.as(auth, () -> controller.fleetStats()).getBody();

        assertThat(stats).isNotNull();
        assertThat(stats.activeThisMonth()).isEqualTo(1L);
    }

    @Test
    @DisplayName("a caller with no team gets an empty fleet, not a 500")
    void noTeamReturnsEmpty() {
        Authentication auth = authFor(1L);

        FleetUsageStats stats = TestAuth.as(auth, () -> controller.fleetStats()).getBody();

        assertThat(stats).isNotNull();
        assertThat(stats.editorsDeployed()).isEqualTo(0L);
        assertThat(stats.activeThisMonth()).isNull();
        assertThat(stats.pdfsProcessed()).isNull();
    }

    @Test
    @DisplayName("an unauthenticated request is 401")
    void unauthenticatedIs401() {
        ResponseEntity<FleetUsageStats> res = TestAuth.as(null, () -> controller.fleetStats());

        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }
}
