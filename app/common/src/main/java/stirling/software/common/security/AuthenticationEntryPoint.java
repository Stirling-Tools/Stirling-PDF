package stirling.software.common.security;

import java.io.IOException;

import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/** Starts authentication for an unauthenticated request (redirect, 401, challenge). */
@FunctionalInterface
public interface AuthenticationEntryPoint {

    void commence(
            HttpServletRequest request,
            HttpServletResponse response,
            AuthenticationException authException)
            throws IOException, ServletException;
}
