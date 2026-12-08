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
import stirling.software.common.security.AuthenticationFailureHandler;
import stirling.software.common.security.AuthenticationSuccessHandler;
import stirling.software.common.security.InternalAuthenticationServiceException;
import stirling.software.common.security.SecurityContext;
import stirling.software.common.security.SecurityContextHolder;

/** Spring's template for login endpoints: attempt, then success or failure handling. */
@Slf4j
public abstract class AbstractAuthenticationProcessingFilter implements Filter {

    private final RequestMatcher requiresAuthentication;
    private AuthenticationSuccessHandler successHandler =
            new SavedRequestAwareAuthenticationSuccessHandler();
    private AuthenticationFailureHandler failureHandler =
            new SimpleUrlAuthenticationFailureHandler();
    private RememberMeServices rememberMeServices = RememberMeServices.NONE;
    private SessionAuthenticationStrategy sessionStrategy = SessionAuthenticationStrategy.NONE;
    private SecurityContextRepository securityContextRepository =
            new RequestAttributeSecurityContextRepository();

    protected AbstractAuthenticationProcessingFilter(RequestMatcher requiresAuthentication) {
        this.requiresAuthentication = requiresAuthentication;
    }

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest request = (HttpServletRequest) req;
        HttpServletResponse response = (HttpServletResponse) res;
        if (!requiresAuthentication(request)) {
            chain.doFilter(request, response);
            return;
        }
        try {
            Authentication result = attemptAuthentication(request, response);
            if (result == null) {
                return;
            }
            sessionStrategy.onAuthentication(result, request, response);
            successfulAuthentication(request, response, chain, result);
        } catch (InternalAuthenticationServiceException e) {
            log.error("An internal error occurred while trying to authenticate the user.", e);
            unsuccessfulAuthentication(request, response, e);
        } catch (AuthenticationException e) {
            unsuccessfulAuthentication(request, response, e);
        }
    }

    protected boolean requiresAuthentication(HttpServletRequest request) {
        return requiresAuthentication.matches(request);
    }

    public abstract Authentication attemptAuthentication(
            HttpServletRequest request, HttpServletResponse response)
            throws AuthenticationException, IOException, ServletException;

    protected void successfulAuthentication(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain chain,
            Authentication authResult)
            throws IOException, ServletException {
        SecurityContext context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(authResult);
        SecurityContextHolder.setContext(context);
        securityContextRepository.saveContext(context, request, response);
        rememberMeServices.loginSuccess(request, response, authResult);
        successHandler.onAuthenticationSuccess(request, response, authResult);
    }

    protected void unsuccessfulAuthentication(
            HttpServletRequest request,
            HttpServletResponse response,
            AuthenticationException failed)
            throws IOException, ServletException {
        SecurityContextHolder.clearContext();
        rememberMeServices.loginFail(request, response);
        failureHandler.onAuthenticationFailure(request, response, failed);
    }

    public void setAuthenticationSuccessHandler(AuthenticationSuccessHandler successHandler) {
        this.successHandler = successHandler;
    }

    public void setAuthenticationFailureHandler(AuthenticationFailureHandler failureHandler) {
        this.failureHandler = failureHandler;
    }

    public void setRememberMeServices(RememberMeServices rememberMeServices) {
        this.rememberMeServices = rememberMeServices;
    }

    public void setSessionAuthenticationStrategy(SessionAuthenticationStrategy sessionStrategy) {
        this.sessionStrategy = sessionStrategy;
    }

    public void setSecurityContextRepository(SecurityContextRepository repository) {
        this.securityContextRepository = repository;
    }
}
