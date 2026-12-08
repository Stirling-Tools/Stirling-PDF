package stirling.software.common.security.web;

import java.io.IOException;
import java.util.List;

import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;

import stirling.software.common.security.AnonymousAuthenticationToken;
import stirling.software.common.security.SecurityContext;
import stirling.software.common.security.SecurityContextHolder;
import stirling.software.common.security.SimpleGrantedAuthority;
import stirling.software.common.security.WebAuthenticationDetails;

public class AnonymousAuthenticationFilter implements Filter {

    private final String key;

    public AnonymousAuthenticationFilter(String key) {
        this.key = key;
    }

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        if (SecurityContextHolder.getContext().getAuthentication() == null) {
            AnonymousAuthenticationToken anonymous =
                    new AnonymousAuthenticationToken(
                            key,
                            "anonymousUser",
                            List.of(new SimpleGrantedAuthority("ROLE_ANONYMOUS")));
            anonymous.setDetails(new WebAuthenticationDetails((HttpServletRequest) req));
            SecurityContext context = SecurityContextHolder.createEmptyContext();
            context.setAuthentication(anonymous);
            SecurityContextHolder.setContext(context);
        }
        chain.doFilter(req, res);
    }
}
