package stirling.software.saas.accountlink;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.enterprise.context.ApplicationScoped;
import java.util.Optional;

import stirling.software.common.annotations.ConditionalOnProperty;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.security.Authentication;

import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.User;
import stirling.software.saas.security.UserTeamResolver;
import stirling.software.saas.util.AuthenticationUtils;

/** Who is allowed to bind a self-hosted instance to a team. */
@ApplicationScoped
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@ConditionalOnProperty(name = "stirling.billing.account-link.enabled", havingValue = "true")
public class LeaderTeamResolver {

    private final UserTeamResolver userTeamResolver;
    private final UserRepository userRepository;

    public LeaderTeamResolver(UserTeamResolver userTeamResolver, UserRepository userRepository) {
        this.userTeamResolver = userTeamResolver;
        this.userRepository = userRepository;
    }

    /**
     * Resolved caller, or an {@code error} status to return ({@code teamId}/{@code userId} null).
     */
    public record LeaderTeam(Long teamId, Long userId, HttpStatus error) {
        public boolean isError() {
            return error != null;
        }
    }

    /** Caller must lead their team. */
    public LeaderTeam resolve(Authentication auth) {
        User user;
        try {
            user = AuthenticationUtils.getCurrentUser(auth, userRepository);
        } catch (SecurityException e) {
            return new LeaderTeam(null, null, HttpStatus.UNAUTHORIZED);
        }
        Optional<Long> teamId = userTeamResolver.teamId(user);
        if (teamId.isEmpty()) {
            return new LeaderTeam(null, null, HttpStatus.FORBIDDEN);
        }
        if (!userTeamResolver.isLeader(user)) {
            return new LeaderTeam(null, null, HttpStatus.FORBIDDEN);
        }
        return new LeaderTeam(teamId.get(), user.getId(), null);
    }
}
