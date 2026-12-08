package stirling.software.common.security.web;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.Authentication;
import stirling.software.common.security.AuthenticationManager;
import stirling.software.common.security.AuthenticationServiceException;
import stirling.software.common.security.UsernamePasswordAuthenticationToken;
import stirling.software.common.security.WebAuthenticationDetailsSource;

/** Form login: POST {@code username} and {@code password} to the processing URL. */
public class UsernamePasswordAuthenticationFilter extends AbstractAuthenticationProcessingFilter {

    public static final String SPRING_SECURITY_FORM_USERNAME_KEY = "username";
    public static final String SPRING_SECURITY_FORM_PASSWORD_KEY = "password";

    private final AuthenticationManager authenticationManager;
    private final WebAuthenticationDetailsSource detailsSource =
            new WebAuthenticationDetailsSource();

    public UsernamePasswordAuthenticationFilter(
            String loginProcessingUrl, AuthenticationManager authenticationManager) {
        super(RequestMatcher.method("POST", loginProcessingUrl));
        this.authenticationManager = authenticationManager;
    }

    @Override
    public Authentication attemptAuthentication(
            HttpServletRequest request, HttpServletResponse response) {
        if (!"POST".equals(request.getMethod())) {
            throw new AuthenticationServiceException(
                    "Authentication method not supported: " + request.getMethod());
        }
        String username = request.getParameter(SPRING_SECURITY_FORM_USERNAME_KEY);
        username = username != null ? username.trim() : "";
        String password = request.getParameter(SPRING_SECURITY_FORM_PASSWORD_KEY);
        password = password != null ? password : "";
        UsernamePasswordAuthenticationToken authRequest =
                UsernamePasswordAuthenticationToken.unauthenticated(username, password);
        authRequest.setDetails(detailsSource.buildDetails(request));
        return authenticationManager.authenticate(authRequest);
    }
}
