package stirling.software.saas.sso;

import java.util.Optional;
import java.util.UUID;

import org.springframework.context.annotation.Profile;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;

import lombok.RequiredArgsConstructor;

import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.repository.TeamMembershipRepository;

/** Enforces company sessions against current membership, including after removal and rejoining. */
@Service
@Profile("saas")
@RequiredArgsConstructor
public class CompanySsoPolicy {
    private final CompanySsoStore store;
    private final UserRepository users;
    private final TeamMembershipRepository memberships;

    /**
     * Resolves an admitted company identity without changing the user's original billing identity.
     */
    public Optional<User> resolve(Jwt jwt) {
        return resolve(jwt, false);
    }

    /** A verified MCP OAuth grant has its own session, separate from browser sign-in. */
    Optional<User> resolveMcpClient(Jwt jwt) {
        return resolve(jwt, true);
    }

    private Optional<User> resolve(Jwt jwt, boolean mcpGrant) {
        var binding = store.binding(UUID.fromString(jwt.getSubject()));
        if (binding.isEmpty()) {
            if (CompanySsoClaims.isSaml(jwt)) throw required(null);
            return Optional.empty();
        }
        User user = users.findById(binding.get().userId()).orElseThrow(() -> required(null));
        assertAccess(user, jwt, mcpGrant);
        return Optional.of(user);
    }

    /** Enforces the workspace sign-in policy for a browser session. */
    public void assertAccess(User user, Jwt jwt) {
        assertAccess(user, jwt, false);
    }

    private void assertAccess(User user, Jwt jwt, boolean mcpGrant) {
        if (jwt == null) throw required(null);
        var binding = store.userBinding(user.getId());
        var connection = binding.flatMap(b -> store.team(b.teamId()));
        boolean saml = CompanySsoClaims.isSaml(jwt);
        if (!user.isEnabled() && (binding.isPresent() || saml))
            throw required(connection.map(CompanySsoStore.Connection::id).orElse(null));
        if (saml || mcpGrant) {
            var c = connection.orElseThrow(() -> required(null));
            if (saml) {
                var login = CompanySsoClaims.saml(jwt).orElseThrow(() -> required(c.id()));
                if (!c.providerId().equals(login.providerId())) throw required(c.id());
            }
            var membership =
                    memberships
                            .findByTeamIdAndUserId(c.teamId(), user.getId())
                            .orElseThrow(() -> required(c.id()));
            if (!c.active()
                    || !binding.orElseThrow().authId().toString().equals(jwt.getSubject())
                    || user.getTeam() == null
                    || user.getTeam().getId() != c.teamId()) {
                throw required(c.id());
            }
            if (!mcpGrant
                    && !store.admitted(
                            UUID.fromString(jwt.getClaimAsString("session_id")),
                            user.getId(),
                            membership.getMembershipId())) {
                throw required(c.id());
            }
            return;
        }
        // A retained binding prevents an SSO identity from being used as an ordinary login.
        // Only current memberships can impose policy on the original account after removal.
        if (binding.filter(b -> b.authId().toString().equals(jwt.getSubject())).isPresent())
            throw required(connection.map(CompanySsoStore.Connection::id).orElse(null));
        for (var membership : memberships.findByUserId(user.getId())) {
            var managed =
                    store.team(membership.getTeam().getId())
                            .filter(CompanySsoStore.Connection::required);
            if (managed.isPresent()) throw required(managed.orElseThrow().id());
        }
    }

    public boolean isManaged(long teamId) {
        return store.team(teamId).filter(CompanySsoStore.Connection::active).isPresent();
    }

    /** Also called by self-removal through the leader API; hiding Leave alone is insufficient. */
    public void assertCanLeave(long teamId) {
        if (isManaged(teamId))
            throw new IllegalStateException(
                    "Your company manages this team. Ask a team leader to remove you.");
    }

    /** Invitations cannot bypass SSO or move a company member into a different billing team. */
    public void assertCanAcceptInvitation(User user, long targetTeamId) {
        Long currentTeamId = user.getTeam() == null ? null : user.getTeam().getId();
        if (!store.lockWorkspace(user.getId(), currentTeamId))
            throw new IllegalStateException(
                    "Your active team changed. Reload before accepting this invitation.");
        assertCanLeave(targetTeamId);
        for (var membership : memberships.findByUserId(user.getId())) {
            assertCanLeave(membership.getTeam().getId());
        }
    }

    private static CompanySsoException required(UUID connection) {
        return new CompanySsoException(
                "COMPANY_SSO_REQUIRED", "Continue with your company's single sign-on.", connection);
    }
}
