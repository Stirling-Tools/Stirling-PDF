package stirling.software.saas.security;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.lang.reflect.Method;
import java.util.List;
import java.util.Set;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import io.quarkus.security.ForbiddenException;

import jakarta.interceptor.InvocationContext;

import stirling.software.common.security.Authentication;
import stirling.software.common.security.PreAuthorize;
import stirling.software.common.security.PreAuthorizeInterceptor;
import stirling.software.common.security.SecurityContextHolder;
import stirling.software.common.security.SimpleGrantedAuthority;
import stirling.software.common.security.UsernamePasswordAuthenticationToken;
import stirling.software.saas.test.ReflectionTestUtils;

/**
 * Settles the "did our admin endpoints ever actually work?" question for {@code
 * @PreAuthorize("hasRole(...)")}: the evaluator de-duplicates the {@code ROLE_} prefix, so the
 * redundant {@code hasRole('ROLE_ADMIN')} spelling used across :proprietary behaves exactly like
 * {@code hasRole('ADMIN')}. (Spring's strict servlet-matcher path no longer exists.)
 */
class PreAuthorizeHasRoleTest {

    private static final Authentication ADMIN_AUTH =
            new UsernamePasswordAuthenticationToken(
                    "alice", "pw", List.of(new SimpleGrantedAuthority("ROLE_ADMIN")));

    @AfterEach
    void clear() {
        SecurityContextHolder.clearContext();
    }

    @PreAuthorize("hasRole('ROLE_ADMIN')")
    void prefixedAdmin() {}

    @PreAuthorize("hasRole('ADMIN')")
    void bareAdmin() {}

    @PreAuthorize("hasRole('EDITOR')")
    void bareEditor() {}

    @PreAuthorize("hasRole('ROLE_EDITOR')")
    void prefixedEditor() {}

    @Test
    void spelHasRole_with_ROLE_ADMIN_matches_authority_ROLE_ADMIN() throws Exception {
        assertTrue(
                allowed("prefixedAdmin", ADMIN_AUTH),
                "The evaluator tolerates the redundant prefix - this is why every"
                        + " @PreAuthorize(\"hasRole('ROLE_ADMIN')\") in :proprietary works.");
    }

    @Test
    void spelHasRole_with_bare_ADMIN_also_matches_authority_ROLE_ADMIN() throws Exception {
        assertTrue(allowed("bareAdmin", ADMIN_AUTH), "Standard form also works.");
    }

    @Test
    void spelHasRole_with_unrelated_role_denies() throws Exception {
        assertFalse(allowed("bareEditor", ADMIN_AUTH));
        assertFalse(allowed("prefixedEditor", ADMIN_AUTH));
    }

    private boolean allowed(String methodName, Authentication auth) throws Exception {
        SecurityContextHolder.getContext().setAuthentication(auth);
        Method method = PreAuthorizeHasRoleTest.class.getDeclaredMethod(methodName);
        InvocationContext ctx = mock(InvocationContext.class);
        when(ctx.getMethod()).thenReturn(method);
        when(ctx.getParameters()).thenReturn(new Object[0]);
        when(ctx.getInterceptorBindings()).thenReturn(Set.of());
        when(ctx.proceed()).thenReturn("proceeded");
        try {
            Object result = ReflectionTestUtils.invokeMethod(new PreAuthorizeInterceptor(), "check", ctx);
            return "proceeded".equals(result);
        } catch (ForbiddenException e) {
            return false;
        }
    }
}
