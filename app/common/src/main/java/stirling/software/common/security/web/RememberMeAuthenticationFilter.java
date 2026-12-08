package stirling.software.common.security.web;

import java.io.IOException;

import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.security.Authentication;
import stirling.software.common.security.AuthenticationException;
import stirling.software.common.security.RememberMeAuthenticationToken;
import stirling.software.common.security.SecurityContext;
import stirling.software.common.security.SecurityContextHolder;

/** Logs the user in from the remember-me cookie when nothing else authenticated them. */
@Slf4j
public class RememberMeAuthenticationFilter implements Filter {

    private final PersistentTokenBasedRememberMeServices rememberMeServices;
    private final SecurityContextRepository securityContextRepository;

    public RememberMeAuthenticationFilter(
            PersistentTokenBasedRememberMeServices rememberMeServices,
            SecurityContextRepository securityContextRepository) {
        this.rememberMeServices = rememberMeServices;
        this.securityContextRepository = securityContextRepository;
    }

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest request = (HttpServletRequest) req;
        HttpServletResponse response = (HttpServletResponse) res;
        if (SecurityContextHolder.getContext().getAuthentication() != null) {
            chain.doFilter(request, response);
            return;
        }
        Authentication rememberMeAuth = rememberMeServices.autoLogin(request, response);
        if (rememberMeAuth != null) {
            try {
                if (!(rememberMeAuth instanceof RememberMeAuthenticationToken token)
                        || token.getKeyHash() != rememberMeServices.getKey().hashCode()) {
                    throw new stirling.software.common.security.BadCredentialsException(
                            "The presented RememberMeAuthenticationToken does not contain the"
                                    + " expected key");
                }
                SecurityContext context = SecurityContextHolder.createEmptyContext();
                context.setAuthentication(rememberMeAuth);
                SecurityContextHolder.setContext(context);
                securityContextRepository.saveContext(context, request, response);
            } catch (AuthenticationException e) {
                log.debug("Failed to authenticate remember-me token", e);
                rememberMeServices.loginFail(request, response);
            }
        }
        chain.doFilter(request, response);
    }
}
