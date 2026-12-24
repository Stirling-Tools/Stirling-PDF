package stirling.software.proprietary.security.saml2;

import static stirling.software.proprietary.security.model.AuthenticationType.SAML2;

import java.io.IOException;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.util.Map;
import java.util.Optional;

import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.SavedRequestAwareAuthenticationSuccessHandler;
import org.springframework.security.web.savedrequest.SavedRequest;

import jakarta.servlet.ServletException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;

import lombok.AllArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.exception.UnsupportedProviderException;
import stirling.software.common.util.RequestUriUtils;
import stirling.software.proprietary.audit.AuditEventType;
import stirling.software.proprietary.audit.AuditLevel;
import stirling.software.proprietary.audit.Audited;
import stirling.software.proprietary.security.model.AuthenticationType;
import stirling.software.proprietary.security.model.exception.UserLimitExceededException;
import stirling.software.proprietary.security.oauth2.TauriOAuthUtils;
import stirling.software.proprietary.security.service.JwtServiceInterface;
import stirling.software.proprietary.security.service.LoginAttemptService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.security.util.DesktopClientUtils;

@AllArgsConstructor
@Slf4j
public class CustomSaml2AuthenticationSuccessHandler
        extends SavedRequestAwareAuthenticationSuccessHandler {

    private static final String SPA_REDIRECT_COOKIE = "stirling_redirect_path";
    private static final String DEFAULT_CALLBACK_PATH = "/auth/callback";

    private LoginAttemptService loginAttemptService;
    private ApplicationProperties.Security.SAML2 saml2Properties;
    private UserService userService;
    private final JwtServiceInterface jwtService;
    private final stirling.software.proprietary.service.UserLicenseSettingsService
            licenseSettingsService;
    private final ApplicationProperties applicationProperties;

    @Override
    @Audited(type = AuditEventType.USER_LOGIN, level = AuditLevel.BASIC)
    public void onAuthenticationSuccess(
            HttpServletRequest request, HttpServletResponse response, Authentication authentication)
            throws ServletException, IOException {

        Object principal = authentication.getPrincipal();
        log.debug("Starting SAML2 authentication success handling");

        if (principal instanceof CustomSaml2AuthenticatedPrincipal saml2Principal) {
            String username = saml2Principal.name();
            log.debug("Authenticated principal found for user: {}", username);

            boolean userExists = userService.usernameExistsIgnoreCase(username);

            var user = userService.findByUsernameIgnoreCase(username).orElse(null);
            if (!licenseSettingsService.isSamlEligible(user)) {
                rejectToLogin(request, response, "saml2RequiresLicense");
                return;
            }

            HttpSession session = request.getSession(false);
            String contextPath = request.getContextPath();
            SavedRequest savedRequest =
                    (session != null)
                            ? (SavedRequest) session.getAttribute("SPRING_SECURITY_SAVED_REQUEST")
                            : null;

            log.debug(
                    "Session exists: {}, Saved request exists: {}",
                    session != null,
                    savedRequest != null);

            if (loginAttemptService.isBlocked(username)) {
                log.debug("User {} is blocked due to too many login attempts", username);
                rejectToLogin(request, response, "locked");
                return;
            }

            if (userExists && userService.isUserDisabled(username)) {
                rejectToLogin(request, response, "userIsDisabled");
                return;
            }

            boolean hasPassword = userExists && userService.hasPassword(username);
            boolean isSsoUser =
                    userExists && userService.isSsoAuthenticationTypeByUsername(username);
            log.debug(
                    "User status - Exists: {}, Has password: {}, Is SSO user: {}",
                    userExists,
                    hasPassword,
                    isSsoUser);

            if (userExists && hasPassword && !isSsoUser) {
                log.debug("User {} exists with password but is not an SSO user", username);
                rejectToLogin(request, response, "userAlreadyExistsWeb");
                return;
            }
            if (!userExists && saml2Properties.getBlockRegistration()) {
                log.debug("Registration blocked for new user '{}'", username);
                rejectToLogin(request, response, "oAuth2AdminBlockedUser");
                return;
            }
            if (!userExists && !saml2Properties.getAutoCreateUser()) {
                log.debug("Auto-create disabled for new user '{}'", username);
                rejectToLogin(request, response, "oAuth2AutoCreateDisabled");
                return;
            }
            // processSSOPostLogin skips invalid names silently, leaving a dead session
            if (!userExists && !userService.isUsernameValid(username)) {
                log.debug("Rejected invalid username '{}' for new SSO user", username);
                rejectToLogin(request, response, "invalidUsername");
                return;
            }
            if (!userExists && licenseSettingsService.wouldExceedLimit(1)) {
                rejectToLogin(request, response, "maxUsersReached");
                return;
            }

            if (savedRequest != null
                    && !RequestUriUtils.isStaticResource(
                            contextPath, savedRequest.getRedirectUrl())) {
                log.debug(
                        "Valid saved request found, redirecting to original destination: {}",
                        savedRequest.getRedirectUrl());
                super.onAuthenticationSuccess(request, response, authentication);
            } else {
                log.debug(
                        "Processing SAML2 authentication with autoCreateUser: {}",
                        saml2Properties.getAutoCreateUser());

                try {
                    // Extract SSO provider information from SAML2 assertion
                    String ssoProviderId = saml2Principal.nameId();
                    String ssoProvider = "saml2"; // fixme

                    log.debug(
                            "Processing SSO post-login for user: {} (Provider: {}, ProviderId: {})",
                            username,
                            ssoProvider,
                            ssoProviderId);

                    userService.processSSOPostLogin(
                            username,
                            ssoProviderId,
                            ssoProvider,
                            saml2Properties.getAutoCreateUser(),
                            SAML2);
                    log.debug("Successfully processed authentication for user: {}", username);

                    // Generate JWT if v2 is enabled
                    if (jwtService.isJwtEnabled()) {
                        Map<String, Object> claims = Map.of("authType", AuthenticationType.SAML2);

                        // Desktop SSO finishes in the system browser, so trust the relay state
                        boolean isDesktopClient =
                                DesktopClientUtils.isDesktopClient(request)
                                        || TauriSamlUtils.isTauriRelayState(request);
                        String jwt;
                        if (isDesktopClient) {
                            // Desktop: Use configured desktop token expiry (default 30 days)
                            int desktopExpiryMinutes =
                                    DesktopClientUtils.getDesktopTokenExpiryMinutes(
                                            applicationProperties);
                            jwt = jwtService.generateToken(username, claims, desktopExpiryMinutes);
                            log.info(
                                    "Issued DESKTOP SAML token for user '{}': expiry={}min ({}d)",
                                    username,
                                    desktopExpiryMinutes,
                                    desktopExpiryMinutes / 1440);
                        } else {
                            // Web: Use default expiry
                            jwt = jwtService.generateToken(authentication, claims);
                            log.debug("Issued WEB SAML token for user '{}'", username);
                        }

                        // Build context-aware redirect URL based on the original request
                        String redirectUrl =
                                buildContextAwareRedirectUrl(request, response, contextPath, jwt);

                        response.sendRedirect(redirectUrl);
                    } else {
                        // v1: redirect directly to home
                        response.sendRedirect(contextPath + "/");
                    }
                } catch (UserLimitExceededException e) {
                    // Another sign-up can take the last seat after the check above
                    log.debug("Licence user limit reached for new SAML user: {}", username);
                    rejectToLogin(request, response, "maxUsersReached");
                } catch (IllegalArgumentException | SQLException | UnsupportedProviderException e) {
                    log.debug("Invalid username detected for user: {}", username);
                    rejectToLogin(request, response, "invalidUsername");
                }
            }
        } else {
            log.debug("Non-SAML2 principal detected, delegating to parent handler");
            super.onAuthenticationSuccess(request, response, authentication);
        }
    }

    /**
     * Builds a context-aware redirect URL based on the request's origin
     *
     * @param request The HTTP request
     * @param contextPath The application context path
     * @param jwt The JWT token to include
     * @return The appropriate redirect URL
     */
    private String buildContextAwareRedirectUrl(
            HttpServletRequest request,
            HttpServletResponse response,
            String contextPath,
            String jwt) {
        String redirectPath = resolveRedirectPath(request, contextPath);
        String origin = resolveOrigin();
        clearRedirectCookie(response);
        String url = origin + redirectPath + "#access_token=" + jwt;

        String nonce = TauriSamlUtils.extractNonceFromRequest(request);
        if (nonce != null) {
            url +=
                    "&nonce="
                            + java.net.URLEncoder.encode(
                                    nonce, java.nio.charset.StandardCharsets.UTF_8);
        }
        return url;
    }

    // The session already holds this SAML principal, so it must go before the user is sent away.
    private void rejectToLogin(
            HttpServletRequest request, HttpServletResponse response, String errorCode)
            throws IOException {
        SecurityContextHolder.clearContext();
        HttpSession session = request.getSession(false);
        if (session != null) {
            session.invalidate();
        }
        // Remember-me would sign the browser straight back in on its next request
        String contextPath = request.getContextPath();
        Cookie rememberMe = new Cookie("remember-me", null);
        rememberMe.setPath(contextPath.isEmpty() ? "/" : contextPath);
        rememberMe.setMaxAge(0);
        rememberMe.setHttpOnly(true);
        rememberMe.setSecure(true);
        response.addCookie(rememberMe);
        if (TauriSamlUtils.isTauriRelayState(request)) {
            // The desktop app waits for this callback, which only the backend serves
            String nonce = TauriSamlUtils.extractNonceFromRequest(request);
            String nonceQuery =
                    nonce == null
                            ? ""
                            : "&nonce=" + URLEncoder.encode(nonce, StandardCharsets.UTF_8);
            response.sendRedirect(
                    TauriOAuthUtils.defaultTauriCallbackPath(contextPath)
                            + "?errorOAuth="
                            + errorCode
                            + nonceQuery);
            return;
        }
        response.sendRedirect(resolveOrigin() + contextPath + "/login?errorOAuth=" + errorCode);
    }

    // Relative redirects preserve the browser's origin without trusting proxy or Referer headers.
    private String resolveOrigin() {
        String configured = applicationProperties.getSystem().getFrontendUrl();
        return configured == null || configured.isBlank()
                ? ""
                : configured.trim().replaceAll("/+$", "");
    }

    private String resolveRedirectPath(HttpServletRequest request, String contextPath) {
        if (TauriSamlUtils.isTauriRelayState(request)) {
            return TauriOAuthUtils.defaultTauriCallbackPath(contextPath);
        }
        return extractRedirectPathFromCookie(request)
                .filter(TauriOAuthUtils::isLocalRedirectPath)
                .orElseGet(() -> defaultCallbackPath(contextPath));
    }

    private Optional<String> extractRedirectPathFromCookie(HttpServletRequest request) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) {
            return Optional.empty();
        }
        for (Cookie cookie : cookies) {
            if (SPA_REDIRECT_COOKIE.equals(cookie.getName())) {
                try {
                    String value =
                            URLDecoder.decode(cookie.getValue(), StandardCharsets.UTF_8).trim();
                    if (!value.isEmpty()) return Optional.of(value);
                } catch (IllegalArgumentException e) {
                    return Optional.empty();
                }
            }
        }
        return Optional.empty();
    }

    private String defaultCallbackPath(String contextPath) {
        if (contextPath == null
                || contextPath.isBlank()
                || "/".equals(contextPath)
                || "\\".equals(contextPath)) {
            return DEFAULT_CALLBACK_PATH;
        }
        return contextPath + DEFAULT_CALLBACK_PATH;
    }

    private void clearRedirectCookie(HttpServletResponse response) {
        ResponseCookie cookie =
                ResponseCookie.from(SPA_REDIRECT_COOKIE, "")
                        .path("/")
                        .sameSite("Lax")
                        .maxAge(0)
                        .build();
        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString());
    }
}
