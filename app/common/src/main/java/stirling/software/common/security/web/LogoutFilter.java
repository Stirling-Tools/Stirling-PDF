package stirling.software.common.security.web;

import java.io.IOException;
import java.util.List;

import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.Authentication;
import stirling.software.common.security.LogoutHandler;
import stirling.software.common.security.LogoutSuccessHandler;
import stirling.software.common.security.SecurityContextHolder;

public class LogoutFilter implements Filter {

    private final RequestMatcher matcher;
    private final LogoutSuccessHandler successHandler;
    private final List<LogoutHandler> handlers;

    public LogoutFilter(
            RequestMatcher matcher,
            LogoutSuccessHandler successHandler,
            List<LogoutHandler> handlers) {
        this.matcher = matcher;
        this.successHandler = successHandler;
        this.handlers = List.copyOf(handlers);
    }

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest request = (HttpServletRequest) req;
        HttpServletResponse response = (HttpServletResponse) res;
        if (!matcher.matches(request)) {
            chain.doFilter(request, response);
            return;
        }
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        for (LogoutHandler handler : handlers) {
            handler.logout(request, response, auth);
        }
        successHandler.onLogoutSuccess(request, response, auth);
    }
}
