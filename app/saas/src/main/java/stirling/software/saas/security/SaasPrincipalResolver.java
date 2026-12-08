package stirling.software.saas.security;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.enterprise.context.ApplicationScoped;
import java.util.HashSet;
import java.util.Set;


import stirling.software.proprietary.access.model.PrincipalRef;
import stirling.software.proprietary.access.service.PrincipalResolver;
import stirling.software.proprietary.security.model.User;

/** USER/TEAM only: SaaS has no org concept, so an ORG grant must never match across tenants. */
@ApplicationScoped
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
public class SaasPrincipalResolver implements PrincipalResolver {

    @Override
    public Set<PrincipalRef> principalsOf(User user) {
        if (user == null) {
            return Set.of();
        }
        Set<PrincipalRef> principals = new HashSet<>();
        principals.add(PrincipalRef.user(user.getId()));
        if (user.getTeam() != null) {
            principals.add(PrincipalRef.team(user.getTeam().getId()));
        }
        return principals;
    }
}
