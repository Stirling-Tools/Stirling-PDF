package stirling.software.saas.security;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.enterprise.context.ApplicationScoped;
import java.util.List;
import java.util.Objects;


import lombok.RequiredArgsConstructor;

import stirling.software.proprietary.audit.PortalAuditScope;
import stirling.software.proprietary.audit.PortalAuditScopeResolver;
import stirling.software.proprietary.security.repository.TeamMembershipRepository;

/** SaaS audit visibility: admins see the server; team LEADERs see their team (by member email). */
@ApplicationScoped
@jakarta.enterprise.inject.Alternative
@jakarta.annotation.Priority(1)
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@RequiredArgsConstructor
public class SaasPortalAuditScopeResolver implements PortalAuditScopeResolver {

    private final TeamSecurityExpressions teamSecurity;
    private final TeamMembershipRepository membershipRepository;

    @Override
    public PortalAuditScope resolve() {
        if (PortalAuditScopeResolver.hasAdminAuthority()) {
            return PortalAuditScope.server();
        }
        if (!teamSecurity.isCurrentUserTeamLeader()) {
            return PortalAuditScope.denied();
        }
        Long teamId = teamSecurity.currentUserTeamId();
        if (teamId == null) {
            return PortalAuditScope.denied();
        }
        List<String> memberEmails =
                membershipRepository.findByTeamId(teamId).stream()
                        .map(m -> m.getUser() == null ? null : m.getUser().getEmail())
                        .filter(Objects::nonNull)
                        .toList();
        return PortalAuditScope.team("team:" + teamId, memberEmails);
    }
}
