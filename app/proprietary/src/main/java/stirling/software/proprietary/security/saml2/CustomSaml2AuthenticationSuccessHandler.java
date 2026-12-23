package stirling.software.proprietary.security.saml2;

import static stirling.software.proprietary.security.model.AuthenticationType.SAML2;

import java.io.IOException;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.util.Map;
import java.util.Optional;

import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.security.authentication.LockedException;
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
import stirling.software.proprietary.security.oauth2.TauriOAuthUtils;
import stirling.software.proprietary.security.service.JwtServiceInterface;
import stirling.software.proprietary.security.service.LoginAttemptService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.security.util.DesktopClientUtils;
import stirling.software.proprietary.security.util.UsernameRules;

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
            // Accounts are stored in NFC. Every lookup and every token subject below uses that
            // form, so an assertion carrying the decomposed spelling reaches the account it
            // names instead of passing as a new user. Validation still sees the raw name.
            String storedName = UsernameRules.normalize(username);

            boolean userExists = userService.usernameExistsIgnoreCase(storedName);

            var user = userService.findByUsernameIgnoreCase(storedName).orElse(null);
            if (!licenseSettingsService.isSamlEligible(user)) {
                SecurityContextHolder.clearContext();
                HttpSession deniedSession = request.getSession(false);
                if (deniedSession != null) deniedSession.invalidate();
                response.sendRedirect(resolveOrigin() + "/logout?saml2RequiresLicense=true");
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

                if (loginAttemptService.isBlocked(storedName)) {
                    log.debug("User {} is blocked due to too many login attempts", username);
                    if (session != null) {
                        session.removeAttribute("SPRING_SECURITY_SAVED_REQUEST");
                    }
                    throw new LockedException(
                            "Your account has been locked due to too many failed login attempts.");
                }

                boolean hasPassword = userExists && userService.hasPassword(storedName);
                boolean isSsoUser =
                        userExists && userService.isSsoAuthenticationTypeByUsername(storedName);
                boolean isSAML2User =
                        userExists && userService.isAuthenticationTypeByUsername(storedName, SAML2);

                log.debug(
                        "User status - Exists: {}, Has password: {}, Is SSO user: {}, Is SAML2 user: {}",
                        userExists,
                        hasPassword,
                        isSsoUser,
                        isSAML2User);

                if (userExists && hasPassword && !isSsoUser) {
                    log.debug(
                            "User {} exists with password but is not an SSO user, redirecting to logout",
                            username);
                    String origin = resolveOrigin();
                    response.sendRedirect(origin + "/logout?oAuth2AuthenticationErrorWeb=true");
                    return;
                }

                try {
                    // Block new users only if: blockRegistration is true OR autoCreateUser is false
                    if (!userExists
                            && (saml2Properties.getBlockRegistration()
                                    || !saml2Properties.getAutoCreateUser())) {
                        log.debug(
                                "Registration blocked for new user '{}' (blockRegistration: {}, autoCreateUser: {})",
                                username,
                                saml2Properties.getBlockRegistration(),
                                saml2Properties.getAutoCreateUser());
                        String origin = resolveOrigin();
                        response.sendRedirect(origin + "/login?errorOAuth=oAuth2AdminBlockedUser");
                        return;
                    }
                    if (!userExists && licenseSettingsService.wouldExceedLimit(1)) {
                        String origin = resolveOrigin();
                        response.sendRedirect(origin + "/logout?maxUsersReached=true");
                        return;
                    }
                    // processSSOPostLogin skips invalid names silently, leaving a dead session
                    if (!userExists && !userService.isUsernameValid(username)) {
                        response.sendRedirect(contextPath + "/logout?invalidUsername=true");
                        return;
                    }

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
                            jwt =
                                    jwtService.generateToken(
                                            storedName, claims, desktopExpiryMinutes);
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
                } catch (IllegalArgumentException | SQLException | UnsupportedProviderException e) {
                    log.debug(
                            "Invalid username detected for user: {}, redirecting to logout",
                            username);
                    response.sendRedirect(contextPath + "/logout?invalidUsername=true");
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
