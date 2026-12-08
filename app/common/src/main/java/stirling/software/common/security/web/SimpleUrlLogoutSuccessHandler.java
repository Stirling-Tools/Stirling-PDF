package stirling.software.common.security.web;

import java.io.IOException;

import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.Authentication;
import stirling.software.common.security.LogoutSuccessHandler;

public class SimpleUrlLogoutSuccessHandler extends SimpleUrlAuthenticationSuccessHandler
        implements LogoutSuccessHandler {

    @Override
    public void onLogoutSuccess(
            HttpServletRequest request, HttpServletResponse response, Authentication authentication)
            throws IOException, ServletException {
        super.handle(request, response, authentication);
    }
}
