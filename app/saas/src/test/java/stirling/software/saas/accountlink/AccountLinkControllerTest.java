package stirling.software.saas.accountlink;

import stirling.software.saas.test.TestAuth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.security.UsernamePasswordAuthenticationToken;
import stirling.software.common.security.Authentication;
import stirling.software.common.security.SimpleGrantedAuthority;

import stirling.software.common.model.enumeration.TeamRole;
import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.model.TeamMembership;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.repository.TeamMembershipRepository;
import stirling.software.saas.accountlink.AccountLinkController.InstanceRow;
import stirling.software.saas.security.UserTeamResolver;
import stirling.software.saas.util.AuthenticationUtils;

/**
 * Pure-Mockito unit tests for {@link AccountLinkController} — the leader-only auth ladder, and that
 * the team is always derived from the caller's membership (never the request). Mirrors {@code
 * PaygInvoicesControllerTest}'s static-mock of {@link AuthenticationUtils}.
 */
@ExtendWith(MockitoExtension.class)
class AccountLinkControllerTest {

    @Mock private AccountLinkService service;
    @Mock private TeamMembershipRepository memberRepo;
    @Mock private UserRepository userRepository;

    private AccountLinkController controller;
    private Authentication auth;

    @BeforeEach
    void setUp() {
        // Real resolver over the mocked repositories: the leader ladder moved into
        // LeaderTeamResolver, and these tests are still asserting that ladder's behaviour
        // through the controller.
        controller =
                new AccountLinkController(
                        service,
                        new LeaderTeamResolver(new UserTeamResolver(memberRepo), userRepository));
        auth =
                // Anonymous tokens never reach the resource method here, so use an authenticated one
                new UsernamePasswordAuthenticationToken(
                        "anonymousUser", null, List.of(new SimpleGrantedAuthority("ROLE_USER")));
    }

    // The leader ladder used to be asserted through POST /register, which has been removed along
    // with the JWT relay. It is exercised through /instances instead: same resolver, same rungs.

    @Test
    void list_unauthenticated_returns401() {
        try (var mocked = org.mockito.Mockito.mockStatic(AuthenticationUtils.class)) {
            mocked.when(() -> AuthenticationUtils.getCurrentUser(auth, userRepository))
                    .thenThrow(new SecurityException("not authenticated"));

            ResponseEntity<List<InstanceRow>> resp = TestAuth.as(auth, () -> controller.list());

            assertThat(resp.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
            verifyNoInteractions(service);
        }
    }

    @Test
    void list_noMembership_returns403() {
        User user = mockUser(42L);
        try (var mocked = org.mockito.Mockito.mockStatic(AuthenticationUtils.class)) {
            mocked.when(() -> AuthenticationUtils.getCurrentUser(auth, userRepository))
                    .thenReturn(user);
            ResponseEntity<List<InstanceRow>> resp = TestAuth.as(auth, () -> controller.list());

            assertThat(resp.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
            verifyNoInteractions(service);
        }
    }

    @Test
    void list_nonLeader_returns403() {
        User user = mockUser(42L);
        TeamMembership member = membership(7L, TeamRole.MEMBER);
        try (var mocked = org.mockito.Mockito.mockStatic(AuthenticationUtils.class)) {
            mocked.when(() -> AuthenticationUtils.getCurrentUser(auth, userRepository))
                    .thenReturn(user);
            user.setTeam(member.getTeam());
            when(memberRepo.findByTeamIdAndUserId(7L, 42L)).thenReturn(Optional.of(member));

            ResponseEntity<List<InstanceRow>> resp = TestAuth.as(auth, () -> controller.list());

            assertThat(resp.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
            verifyNoInteractions(service);
        }
    }

    @Test
    void list_leader_readsOnlyTheCallersTeam() {
        User user = mockUser(42L);
        TeamMembership leader = membership(7L, TeamRole.LEADER);
        LinkedInstance instance = new LinkedInstance();
        instance.setName("Production");
        when(service.list(7L)).thenReturn(List.of(instance));
        try (var mocked = org.mockito.Mockito.mockStatic(AuthenticationUtils.class)) {
            mocked.when(() -> AuthenticationUtils.getCurrentUser(auth, userRepository))
                    .thenReturn(user);
            user.setTeam(leader.getTeam());
            when(memberRepo.findByTeamIdAndUserId(7L, 42L)).thenReturn(Optional.of(leader));

            ResponseEntity<List<InstanceRow>> resp = TestAuth.as(auth, () -> controller.list());

            assertThat(resp.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(resp.getBody())
                    .singleElement()
                    .extracting(InstanceRow::name)
                    .isEqualTo("Production");
            // The team comes from the caller's membership, never from the request.
            verify(service).list(7L);
        }
    }

    @Test
    void revoke_leader_returns204WhenServiceRevokes() {
        User user = mockUser(42L);
        TeamMembership leader = membership(7L, TeamRole.LEADER);
        when(service.revoke(7L, 11L)).thenReturn(true);
        try (var mocked = org.mockito.Mockito.mockStatic(AuthenticationUtils.class)) {
            mocked.when(() -> AuthenticationUtils.getCurrentUser(auth, userRepository))
                    .thenReturn(user);
            user.setTeam(leader.getTeam());
            when(memberRepo.findByTeamIdAndUserId(7L, 42L)).thenReturn(Optional.of(leader));

            ResponseEntity<Void> resp = TestAuth.as(auth, () -> controller.revoke(11L));

            assertThat(resp.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        }
    }

    @Test
    void revoke_leader_returns404WhenServiceReportsNotFound() {
        User user = mockUser(42L);
        TeamMembership leader = membership(7L, TeamRole.LEADER);
        when(service.revoke(7L, 11L)).thenReturn(false);
        try (var mocked = org.mockito.Mockito.mockStatic(AuthenticationUtils.class)) {
            mocked.when(() -> AuthenticationUtils.getCurrentUser(auth, userRepository))
                    .thenReturn(user);
            user.setTeam(leader.getTeam());
            when(memberRepo.findByTeamIdAndUserId(7L, 42L)).thenReturn(Optional.of(leader));

            ResponseEntity<Void> resp = TestAuth.as(auth, () -> controller.revoke(11L));

            assertThat(resp.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        }
    }

    @Test
    void rename_nonLeaderReturns403() {
        User user = mockUser(42L);
        TeamMembership member = membership(7L, TeamRole.MEMBER);
        user.setTeam(member.getTeam());
        when(memberRepo.findByTeamIdAndUserId(7L, 42L)).thenReturn(Optional.of(member));
        try (var mocked = org.mockito.Mockito.mockStatic(AuthenticationUtils.class)) {
            mocked.when(() -> AuthenticationUtils.getCurrentUser(auth, userRepository))
                    .thenReturn(user);

            assertThat(
                            TestAuth.as(auth, () -> controller.rename(
                                            11L,
                                            new AccountLinkController.RenameRequest("London")))
                                    .getStatusCode())
                    .isEqualTo(HttpStatus.FORBIDDEN);
            verifyNoInteractions(service);
        }
    }

    @Test
    void rename_usesTheCallersTeamAndReturnsNotFoundForUnownedInstances() {
        User user = mockUser(42L);
        TeamMembership leader = membership(7L, TeamRole.LEADER);
        user.setTeam(leader.getTeam());
        when(memberRepo.findByTeamIdAndUserId(7L, 42L)).thenReturn(Optional.of(leader));
        when(service.rename(7L, 11L, "London")).thenReturn(true);
        try (var mocked = org.mockito.Mockito.mockStatic(AuthenticationUtils.class)) {
            mocked.when(() -> AuthenticationUtils.getCurrentUser(auth, userRepository))
                    .thenReturn(user);

            assertThat(
                            TestAuth.as(auth, () -> controller.rename(
                                            11L,
                                            new AccountLinkController.RenameRequest("London")))
                                    .getStatusCode())
                    .isEqualTo(HttpStatus.NO_CONTENT);
            assertThat(
                            TestAuth.as(auth, () -> controller.rename(
                                            99L,
                                            new AccountLinkController.RenameRequest("London")))
                                    .getStatusCode())
                    .isEqualTo(HttpStatus.NOT_FOUND);
            verify(service).rename(7L, 11L, "London");
        }
    }

    @Test
    void renameRequest_limitsLabelLengthButAllowsClearingIt() {
        try (var factory = jakarta.validation.Validation.buildDefaultValidatorFactory()) {
            var validator = factory.getValidator();
            assertThat(validator.validate(new AccountLinkController.RenameRequest("a".repeat(256))))
                    .hasSize(1);
            assertThat(validator.validate(new AccountLinkController.RenameRequest("a".repeat(255))))
                    .isEmpty();
            assertThat(validator.validate(new AccountLinkController.RenameRequest(null))).isEmpty();
        }
    }

    private static User mockUser(long id) {
        User u = new User();
        u.setId(id);
        return u;
    }

    private static TeamMembership membership(long teamId, TeamRole role) {
        Team team = new Team();
        team.setId(teamId);
        TeamMembership tm = new TeamMembership();
        tm.setTeam(team);
        tm.setRole(role);
        return tm;
    }
}
