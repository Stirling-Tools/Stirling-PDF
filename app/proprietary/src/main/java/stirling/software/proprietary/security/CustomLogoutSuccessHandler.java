package stirling.software.proprietary.security;

import java.io.IOException;
import java.util.Optional;

import org.springframework.security.authentication.AuthenticationTrustResolver;
import org.springframework.security.authentication.AuthenticationTrustResolverImpl;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.client.authentication.OAuth2AuthenticationToken;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.security.saml2.provider.service.authentication.Saml2Authentication;
import org.springframework.security.web.authentication.logout.SimpleUrlLogoutSuccessHandler;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.ApplicationProperties.Security.OAUTH2;
import stirling.software.common.util.RegexPatternUtils;
import stirling.software.common.util.UrlUtils;
import stirling.software.proprietary.audit.AuditEventType;
import stirling.software.proprietary.audit.AuditLevel;
import stirling.software.proprietary.audit.Audited;
import stirling.software.proprietary.security.saml2.CustomSaml2AuthenticatedPrincipal;
import stirling.software.proprietary.security.service.JwtServiceInterface;
import stirling.software.proprietary.security.service.SsoLogoutService;
import stirling.software.proprietary.security.util.RedirectBaseUrl;
import stirling.software.proprietary.service.AiUserDataService;

@Slf4j
@RequiredArgsConstructor
public class CustomLogoutSuccessHandler extends SimpleUrlLogoutSuccessHandler {

    public static final String LOGOUT_PATH = "/login?logout=true";

    private final ApplicationProperties.Security securityProperties;

    private final JwtServiceInterface jwtService;

    private final AiUserDataService aiUserDataService;

    private final ApplicationProperties applicationProperties;

    // Null in tests and when no SSO is configured
    private final SsoLogoutService ssoLogoutService;

    private static final AuthenticationTrustResolver TRUST_RESOLVER =
            new AuthenticationTrustResolverImpl();

    @Override
    @Audited(type = AuditEventType.USER_LOGOUT, level = AuditLevel.BASIC)
    public void onLogoutSuccess(
            HttpServletRequest request, HttpServletResponse response, Authentication authentication)
            throws IOException {

        String username = resolveUsername(request, authentication);
        if (username != null) {
            aiUserDataService.purgeUserDocuments(username);
        }

        if (!response.isCommitted()) {
            if (authentication != null) {
                switch (authentication) {
                    case Saml2Authentication samlAuthentication ->
                            // Handle SAML2 logout redirection
                            getRedirect_saml2(request, response, samlAuthentication);
                    case OAuth2AuthenticationToken oAuthToken ->
                            // Handle OAuth2 logout redirection
                            getRedirect_oauth2(request, response, oAuthToken);
                    case UsernamePasswordAuthenticationToken usernamePasswordAuthenticationToken ->
                            // Handle Username/Password logout
                            getRedirectStrategy().sendRedirect(request, response, LOGOUT_PATH);
                    default -> {
                        // Handle unknown authentication types
                        log.error(
                                "Authentication class unknown: {}",
                                authentication.getClass().getSimpleName());
                        getRedirectStrategy().sendRedirect(request, response, LOGOUT_PATH);
                    }
                }
            } else {
                if (jwtService != null) {
                    String token = jwtService.extractToken(request);
                    if (token != null && !token.isBlank()) {
                        getRedirectStrategy().sendRedirect(request, response, LOGOUT_PATH);
                        return;
                    }
                }
                // checkForErrors returns only the query, so the login path must be prepended
                String path = "/login?" + checkForErrors(request);
                getRedirectStrategy().sendRedirect(request, response, path);
            }
        }
    }

    /**
     * Pick the right name to purge under. JWT cookie wins if present and parseable; we fall through
     * to whatever Spring handed us only when there's no cookie. Spring's anonymous principal is
     * filtered out via {@link AuthenticationTrustResolver} so we don't purge under that
     * pseudo-user.
     */
    private String resolveUsername(HttpServletRequest request, Authentication authentication) {
        if (jwtService != null) {
            String fromCookie = jwtService.extractUsernameFromRequestAllowExpired(request);
            if (fromCookie != null) {
                return fromCookie;
            }
        }
        if (authentication == null || TRUST_RESOLVER.isAnonymous(authentication)) {
            return null;
        }
        String name = authentication.getName();
        return (name != null && !name.isBlank()) ? name : null;
    }

    // SAML2: send the browser to the IdP's single logout so its session ends too
    private void getRedirect_saml2(
            HttpServletRequest request,
            HttpServletResponse response,
            Saml2Authentication samlAuthentication)
            throws IOException {
        String landingQuery = checkForErrors(request);
        if (!"logout=true".equals(landingQuery)) {
            // Login was refused (e.g. maxUsersReached); the IdP round trip would drop the error
            getRedirectStrategy().sendRedirect(request, response, "/login?" + landingQuery);
            return;
        }
        Optional<String> idpLogout = Optional.empty();
        if (ssoLogoutService != null
                && samlAuthentication.getPrincipal()
                        instanceof CustomSaml2AuthenticatedPrincipal principal) {
            idpLogout =
                    ssoLogoutService.idpLogoutUrl(request, SsoLogoutService.samlClaim(principal));
        }
        if (idpLogout.isPresent()) {
            response.sendRedirect(idpLogout.get());
            return;
        }
        log.warn("SAML single logout unavailable; only the local session was ended");
        getRedirectStrategy().sendRedirect(request, response, LOGOUT_PATH);
    }

    // OAuth2: OIDC RP-initiated logout when the provider publishes an end_session_endpoint
    private void getRedirect_oauth2(
            HttpServletRequest request,
            HttpServletResponse response,
            OAuth2AuthenticationToken oAuthToken)
            throws IOException {
        OAUTH2 oauth = securityProperties.getOauth2();
        String path = checkForErrors(request);
        String baseUrl =
                RedirectBaseUrl.landingBase(
                                oauth.getRedirectBaseUrl(),
                                applicationProperties.getSystem().getFrontendUrl())
                        .orElseGet(() -> UrlUtils.getOrigin(request));
        String redirectUrl = baseUrl + "/login?" + path;

        if ("logout=true".equals(path)
                && ssoLogoutService != null
                && oAuthToken.getPrincipal() instanceof OidcUser oidcUser) {
            Optional<String> idpLogout =
                    ssoLogoutService.idpLogoutUrl(
                            request,
                            SsoLogoutService.oidcClaim(
                                    oAuthToken.getAuthorizedClientRegistrationId(),
                                    oidcUser.getIdToken().getTokenValue()));
            if (idpLogout.isPresent()) {
                response.sendRedirect(idpLogout.get());
                return;
            }
        }
        log.info("Redirecting to default logout URL: {}", redirectUrl);
        response.sendRedirect(redirectUrl);
    }

    /**
     * Handles different error scenarios during logout. Will return a <code>String</code> containing
     * the error request parameter.
     *
     * @param request the user's <code>HttpServletRequest</code> request.
     * @return a <code>String</code> containing the error request parameter.
     */
    private String checkForErrors(HttpServletRequest request) {
        String errorMessage;
        String path = "logout=true";

        if (request.getParameter("oAuth2AuthenticationErrorWeb") != null) {
            path = "errorOAuth=userAlreadyExistsWeb";
        } else if ((errorMessage = request.getParameter("errorOAuth")) != null) {
            path = "errorOAuth=" + sanitizeInput(errorMessage);
        } else if (request.getParameter("oAuth2AutoCreateDisabled") != null) {
            path = "errorOAuth=oAuth2AutoCreateDisabled";
        } else if (request.getParameter("oAuth2AdminBlockedUser") != null) {
            path = "errorOAuth=oAuth2AdminBlockedUser";
        } else if (request.getParameter("oAuth2RequiresLicense") != null) {
            path = "errorOAuth=oAuth2RequiresLicense";
        } else if (request.getParameter("saml2RequiresLicense") != null) {
            path = "errorOAuth=saml2RequiresLicense";
        } else if (request.getParameter("maxUsersReached") != null) {
            path = "errorOAuth=maxUsersReached";
        } else if (request.getParameter("userIsDisabled") != null) {
            path = "errorOAuth=userIsDisabled";
        } else if (request.getParameter("invalidUsername") != null) {
            path = "errorOAuth=invalidUsername";
        } else if ((errorMessage = request.getParameter("error")) != null) {
            path = "errorOAuth=" + sanitizeInput(errorMessage);
        } else if (request.getParameter("badCredentials") != null) {
            path = "errorOAuth=badCredentials";
        }

        return path;
    }

    /**
     * Sanitize input to avoid potential security vulnerabilities. Will return a sanitised <code>
     * String</code>.
     *
     * @return a sanitised <code>String</code>
     */
    private String sanitizeInput(String input) {
        return RegexPatternUtils.getInstance()
                .getInputSanitizePattern()
                .matcher(input)
                .replaceAll("");
    }
}
