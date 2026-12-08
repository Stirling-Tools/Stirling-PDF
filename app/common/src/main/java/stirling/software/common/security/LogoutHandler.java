package stirling.software.common.security;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

@FunctionalInterface
public interface LogoutHandler {

    void logout(
            HttpServletRequest request,
            HttpServletResponse response,
            Authentication authentication);
}
