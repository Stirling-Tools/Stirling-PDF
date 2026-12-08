package stirling.software.common.security.web;

import java.io.IOException;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

@FunctionalInterface
public interface RedirectStrategy {

    void sendRedirect(HttpServletRequest request, HttpServletResponse response, String url)
            throws IOException;
}
