package stirling.software.common.security;

import java.security.Principal;

import io.quarkus.arc.Arc;
import io.quarkus.arc.ArcContainer;
import io.quarkus.arc.InstanceHandle;
import io.quarkus.security.identity.CurrentIdentityAssociation;
import io.quarkus.security.identity.SecurityIdentity;
import io.quarkus.security.runtime.QuarkusSecurityIdentity;

/** Mirrors the thread's {@link Authentication} into the request's Quarkus security identity. */
final class QuarkusIdentityBridge {

    private QuarkusIdentityBridge() {}

    static void sync(Authentication authentication) {
        ArcContainer container = Arc.container();
        if (container == null || !container.requestContext().isActive()) {
            return;
        }
        try (InstanceHandle<CurrentIdentityAssociation> handle =
                container.instance(CurrentIdentityAssociation.class)) {
            if (!handle.isAvailable()) {
                return;
            }
            handle.get().setIdentity(toIdentity(authentication));
        }
    }

    static SecurityIdentity toIdentity(Authentication authentication) {
        if (authentication == null
                || authentication instanceof AnonymousAuthenticationToken
                || !authentication.isAuthenticated()) {
            return QuarkusSecurityIdentity.builder().setAnonymous(true).build();
        }
        String name = authentication.getName();
        Principal principal = () -> name;
        QuarkusSecurityIdentity.Builder builder =
                QuarkusSecurityIdentity.builder()
                        .setPrincipal(principal)
                        .addAttribute(Authentication.class.getName(), authentication);
        for (GrantedAuthority authority : authentication.getAuthorities()) {
            builder.addRole(authority.getAuthority());
        }
        return builder.build();
    }
}
