package stirling.software.common.security.web;

import java.util.List;

import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.Authentication;
import stirling.software.common.security.LogoutHandler;

public class CookieClearingLogoutHandler implements LogoutHandler {

    private final List<String> cookieNames;

    public CookieClearingLogoutHandler(String... cookieNames) {
        this.cookieNames = List.of(cookieNames);
    }

    @Override
    public void logout(
            HttpServletRequest request,
            HttpServletResponse response,
            Authentication authentication) {
        for (String name : cookieNames) {
            Cookie cookie = new Cookie(name, null);
            cookie.setPath(request.getContextPath() + "/");
            cookie.setMaxAge(0);
            cookie.setSecure(request.isSecure());
            response.addCookie(cookie);
        }
    }
}
