package stirling.software.common.security.web;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.AuthenticationEntryPoint;
import stirling.software.common.security.AuthenticationException;

public class HttpStatusEntryPoint implements AuthenticationEntryPoint {

    private final int status;

    public HttpStatusEntryPoint(int status) {
        this.status = status;
    }

    @Override
    public void commence(
            HttpServletRequest request, HttpServletResponse response, AuthenticationException e) {
        response.setStatus(status);
    }
}
