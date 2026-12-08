package stirling.software.proprietary.testsupport.forkb;

import java.lang.reflect.Method;
import java.security.Principal;

import io.quarkus.security.identity.SecurityIdentity;
import io.quarkus.security.runtime.QuarkusSecurityIdentity;
import io.quarkus.security.runtime.interceptor.check.RolesAllowedCheck;

import jakarta.annotation.Priority;
import jakarta.annotation.security.RolesAllowed;
import jakarta.interceptor.AroundInvoke;
import jakarta.interceptor.Interceptor;
import jakarta.interceptor.InvocationContext;

import stirling.software.common.security.AnonymousAuthenticationToken;
import stirling.software.common.security.Authentication;
import stirling.software.common.security.GrantedAuthority;
import stirling.software.common.security.SecurityContextHolder;

/**
 * Quarkus's own {@link RolesAllowedCheck} against the identity main's bridge derives from the
 * thread's {@link Authentication}, as the {@code @RolesAllowed} interceptor applies it at runtime.
 */
@Priority(Interceptor.Priority.PLATFORM_BEFORE)
public class RolesAllowedEnforcer implements Interceptors.Bound {

    @Override
    public boolean appliesTo(Class<?> targetClass, Method method) {
        return rolesFor(targetClass, method) != null;
    }

    @AroundInvoke
    public Object check(InvocationContext ctx) throws Exception {
        RolesAllowed roles = rolesFor(ctx.getTarget().getClass(), ctx.getMethod());
        RolesAllowedCheck.of(roles.value()).apply(identity(), ctx.getMethod(), ctx.getParameters());
        return ctx.proceed();
    }

    private static RolesAllowed rolesFor(Class<?> targetClass, Method method) {
        RolesAllowed onMethod = method.getAnnotation(RolesAllowed.class);
        if (onMethod != null) {
            return onMethod;
        }
        for (Class<?> c = targetClass; c != null; c = c.getSuperclass()) {
            if (c.isAnnotationPresent(RolesAllowed.class)) {
                return c.getAnnotation(RolesAllowed.class);
            }
        }
        return null;
    }

    /** Same mapping as main's QuarkusIdentityBridge.toIdentity (package-private there). */
    static SecurityIdentity identity() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null
                || auth instanceof AnonymousAuthenticationToken
                || !auth.isAuthenticated()) {
            return QuarkusSecurityIdentity.builder().setAnonymous(true).build();
        }
        String name = auth.getName();
        Principal principal = () -> name;
        QuarkusSecurityIdentity.Builder builder =
                QuarkusSecurityIdentity.builder().setPrincipal(principal);
        for (GrantedAuthority authority : auth.getAuthorities()) {
            builder.addRole(authority.getAuthority());
        }
        return builder.build();
    }
}
