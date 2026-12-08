package stirling.software.common.security.web;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;

import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.AuthenticationEntryPoint;
import stirling.software.common.security.AuthenticationException;

/** The first entry point whose matcher accepts the request, else the default. */
public class DelegatingAuthenticationEntryPoint implements AuthenticationEntryPoint {

    private final Map<RequestMatcher, AuthenticationEntryPoint> entryPoints = new LinkedHashMap<>();
    private AuthenticationEntryPoint defaultEntryPoint;

    public DelegatingAuthenticationEntryPoint add(
            RequestMatcher matcher, AuthenticationEntryPoint entryPoint) {
        entryPoints.put(matcher, entryPoint);
        if (defaultEntryPoint == null) {
            defaultEntryPoint = entryPoint;
        }
        return this;
    }

    public DelegatingAuthenticationEntryPoint defaultEntryPoint(
            AuthenticationEntryPoint entryPoint) {
        this.defaultEntryPoint = entryPoint;
        return this;
    }

    @Override
    public void commence(
            HttpServletRequest request, HttpServletResponse response, AuthenticationException e)
            throws IOException, ServletException {
        for (Map.Entry<RequestMatcher, AuthenticationEntryPoint> entry : entryPoints.entrySet()) {
            if (entry.getKey().matches(request)) {
                entry.getValue().commence(request, response, e);
                return;
            }
        }
        if (defaultEntryPoint == null) {
            new Http403ForbiddenEntryPoint().commence(request, response, e);
        } else {
            defaultEntryPoint.commence(request, response, e);
        }
    }
}
