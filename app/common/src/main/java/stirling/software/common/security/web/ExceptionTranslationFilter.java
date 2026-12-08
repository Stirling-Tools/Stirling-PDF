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

import stirling.software.common.security.AccessDeniedException;
import stirling.software.common.security.AccessDeniedHandler;
import stirling.software.common.security.Authentication;
import stirling.software.common.security.AuthenticationEntryPoint;
import stirling.software.common.security.AuthenticationException;
import stirling.software.common.security.AuthenticationTrustResolverImpl;
import stirling.software.common.security.InsufficientAuthenticationException;
import stirling.software.common.security.SecurityContextHolder;

/**
 * Turns security exceptions from later filters, and from endpoints (through {@link #handle}), into
 * the entry point (anonymous) or the access-denied handler (authenticated).
 */
@Slf4j
public class ExceptionTranslationFilter implements Filter {

    /** Request attribute holding the active filter, for endpoint exception mappers. */
    public static final String ATTRIBUTE = ExceptionTranslationFilter.class.getName();

    private static final AuthenticationTrustResolverImpl TRUST =
            new AuthenticationTrustResolverImpl();

    private final AuthenticationEntryPoint entryPoint;
    private final AccessDeniedHandler accessDeniedHandler;

    public ExceptionTranslationFilter(
            AuthenticationEntryPoint entryPoint, AccessDeniedHandler accessDeniedHandler) {
        this.entryPoint = entryPoint;
        this.accessDeniedHandler = accessDeniedHandler;
    }

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest request = (HttpServletRequest) req;
        HttpServletResponse response = (HttpServletResponse) res;
        request.setAttribute(ATTRIBUTE, this);
        try {
            chain.doFilter(request, response);
        } catch (AuthenticationException | AccessDeniedException e) {
            if (response.isCommitted()) {
                throw new ServletException(
                        "Unable to handle the Spring Security Exception because the response is"
                                + " already committed.",
                        e);
            }
            handle(request, response, e);
        } catch (ServletException e) {
            RuntimeException cause = securityCause(e);
            if (cause == null || response.isCommitted()) {
                throw e;
            }
            handle(request, response, cause);
        }
    }

    private static RuntimeException securityCause(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof AuthenticationException || t instanceof AccessDeniedException) {
                return (RuntimeException) t;
            }
        }
        return null;
    }

    /** Handles a security exception as Spring's ExceptionTranslationFilter would. */
    public void handle(HttpServletRequest request, HttpServletResponse response, RuntimeException e)
            throws IOException, ServletException {
        if (e instanceof AuthenticationException authException) {
            sendStartAuthentication(request, response, authException);
            return;
        }
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || TRUST.isAnonymous(auth) || TRUST.isRememberMe(auth)) {
            sendStartAuthentication(
                    request,
                    response,
                    new InsufficientAuthenticationException(
                            "Full authentication is required to access this resource"));
        } else {
            accessDeniedHandler.handle(request, response, (AccessDeniedException) e);
        }
    }

    private void sendStartAuthentication(
            HttpServletRequest request,
            HttpServletResponse response,
            AuthenticationException reason)
            throws IOException, ServletException {
        SecurityContextHolder.getContext().setAuthentication(null);
        entryPoint.commence(request, response, reason);
    }
}
