package stirling.software.common.security.web;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.Authentication;

public interface RememberMeServices {

    Authentication autoLogin(HttpServletRequest request, HttpServletResponse response);

    void loginFail(HttpServletRequest request, HttpServletResponse response);

    void loginSuccess(
            HttpServletRequest request,
            HttpServletResponse response,
            Authentication successfulAuthentication);

    RememberMeServices NONE =
            new RememberMeServices() {
                @Override
                public Authentication autoLogin(
                        HttpServletRequest request, HttpServletResponse response) {
                    return null;
                }

                @Override
                public void loginFail(HttpServletRequest request, HttpServletResponse response) {}

                @Override
                public void loginSuccess(
                        HttpServletRequest request,
                        HttpServletResponse response,
                        Authentication a) {}
            };
}
