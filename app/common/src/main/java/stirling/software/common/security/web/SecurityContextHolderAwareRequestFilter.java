package stirling.software.common.security.web;

import java.io.IOException;
import java.security.Principal;

import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;

import stirling.software.common.security.AnonymousAuthenticationToken;
import stirling.software.common.security.Authentication;
import stirling.software.common.security.GrantedAuthority;
import stirling.software.common.security.SecurityContextHolder;
import stirling.software.common.security.UserDetails;

/** Makes getUserPrincipal, getRemoteUser and isUserInRole reflect the security context. */
public class SecurityContextHolderAwareRequestFilter implements Filter {

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        chain.doFilter(new Wrapper((HttpServletRequest) req), res);
    }

    private static final class Wrapper extends HttpServletRequestWrapper {

        Wrapper(HttpServletRequest request) {
            super(request);
        }

        private static Authentication auth() {
            Authentication auth = SecurityContextHolder.getContext().getAuthentication();
            return auth == null || auth instanceof AnonymousAuthenticationToken ? null : auth;
        }

        @Override
        public String getRemoteUser() {
            Authentication auth = auth();
            if (auth == null) {
                return null;
            }
            if (auth.getPrincipal() instanceof UserDetails user) {
                return user.getUsername();
            }
            return auth.getPrincipal() == null ? null : auth.getPrincipal().toString();
        }

        @Override
        public Principal getUserPrincipal() {
            Authentication auth = auth();
            return auth == null || auth.getPrincipal() == null ? null : auth;
        }

        @Override
        public boolean isUserInRole(String role) {
            Authentication auth = auth();
            if (role == null || auth == null || auth.getAuthorities() == null) {
                return false;
            }
            String expected = role.startsWith("ROLE_") ? role : "ROLE_" + role;
            for (GrantedAuthority a : auth.getAuthorities()) {
                if (expected.equals(a.getAuthority())) {
                    return true;
                }
            }
            return false;
        }
    }
}
