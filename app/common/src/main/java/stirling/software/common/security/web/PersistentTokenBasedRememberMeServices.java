package stirling.software.common.security.web;

import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Date;

import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.security.AccountExpiredException;
import stirling.software.common.security.Authentication;
import stirling.software.common.security.AuthenticationException;
import stirling.software.common.security.CookieTheftException;
import stirling.software.common.security.CredentialsExpiredException;
import stirling.software.common.security.DisabledException;
import stirling.software.common.security.InvalidCookieException;
import stirling.software.common.security.LockedException;
import stirling.software.common.security.LogoutHandler;
import stirling.software.common.security.PersistentRememberMeToken;
import stirling.software.common.security.PersistentTokenRepository;
import stirling.software.common.security.RememberMeAuthenticationException;
import stirling.software.common.security.RememberMeAuthenticationToken;
import stirling.software.common.security.UserDetails;
import stirling.software.common.security.UserDetailsService;
import stirling.software.common.security.UsernameNotFoundException;

/** Spring's persistent-token remember-me: series:token cookie rotated on every auto-login. */
@Slf4j
public class PersistentTokenBasedRememberMeServices implements RememberMeServices, LogoutHandler {

    private static final int SERIES_LENGTH = 16;
    private static final int TOKEN_LENGTH = 16;

    private final String key;
    private final UserDetailsService userDetailsService;
    private final PersistentTokenRepository tokenRepository;
    private final SecureRandom random = new SecureRandom();
    private String cookieName = "remember-me";
    private String parameter = "remember-me";
    private int tokenValiditySeconds = 14 * 24 * 60 * 60;
    private Boolean useSecureCookie;
    private boolean alwaysRemember;

    public PersistentTokenBasedRememberMeServices(
            String key,
            UserDetailsService userDetailsService,
            PersistentTokenRepository repository) {
        this.key = key;
        this.userDetailsService = userDetailsService;
        this.tokenRepository = repository;
    }

    public String getKey() {
        return key;
    }

    @Override
    public Authentication autoLogin(HttpServletRequest request, HttpServletResponse response) {
        String cookieValue = extractRememberMeCookie(request);
        if (cookieValue == null) {
            return null;
        }
        if (cookieValue.isEmpty()) {
            cancelCookie(request, response);
            return null;
        }
        try {
            String[] tokens = decodeCookie(cookieValue);
            UserDetails user = processAutoLoginCookie(tokens, request, response);
            checkAccountStatus(user);
            return new RememberMeAuthenticationToken(key, user, user.getAuthorities());
        } catch (CookieTheftException e) {
            cancelCookie(request, response);
            throw e;
        } catch (UsernameNotFoundException e) {
            log.debug("Remember-me login was valid but corresponding user not found.", e);
        } catch (InvalidCookieException e) {
            log.debug("Invalid remember-me cookie: {}", e.getMessage());
        } catch (AccountStatusException e) {
            log.debug("Invalid UserDetails: {}", e.getMessage());
        } catch (RememberMeAuthenticationException e) {
            log.debug(e.getMessage());
        }
        cancelCookie(request, response);
        return null;
    }

    private static final class AccountStatusException extends AuthenticationException {
        AccountStatusException(AuthenticationException cause) {
            super(cause.getMessage(), cause);
        }
    }

    private static void checkAccountStatus(UserDetails user) {
        try {
            if (!user.isAccountNonLocked()) {
                throw new LockedException("User account is locked");
            }
            if (!user.isEnabled()) {
                throw new DisabledException("User is disabled");
            }
            if (!user.isAccountNonExpired()) {
                throw new AccountExpiredException("User account has expired");
            }
            if (!user.isCredentialsNonExpired()) {
                throw new CredentialsExpiredException("User credentials have expired");
            }
        } catch (AuthenticationException e) {
            throw new AccountStatusException(e);
        }
    }

    private UserDetails processAutoLoginCookie(
            String[] cookieTokens, HttpServletRequest request, HttpServletResponse response) {
        if (cookieTokens.length != 2) {
            throw new InvalidCookieException(
                    "Cookie token did not contain 2 tokens, but contained '"
                            + String.join(", ", cookieTokens)
                            + "'");
        }
        String presentedSeries = cookieTokens[0];
        String presentedToken = cookieTokens[1];
        PersistentRememberMeToken token = tokenRepository.getTokenForSeries(presentedSeries);
        if (token == null) {
            throw new RememberMeAuthenticationException(
                    "No persistent token found for series id: " + presentedSeries);
        }
        if (!presentedToken.equals(token.getTokenValue())) {
            tokenRepository.removeUserTokens(token.getUsername());
            throw new CookieTheftException(
                    "Invalid remember-me token (Series/token) mismatch. Implies previous cookie"
                            + " theft attack.");
        }
        if (token.getDate().getTime() + tokenValiditySeconds * 1000L < System.currentTimeMillis()) {
            throw new RememberMeAuthenticationException("Remember-me login has expired");
        }
        PersistentRememberMeToken newToken =
                new PersistentRememberMeToken(
                        token.getUsername(), token.getSeries(), generateTokenData(), new Date());
        try {
            tokenRepository.updateToken(
                    newToken.getSeries(), newToken.getTokenValue(), newToken.getDate());
            addCookie(newToken, request, response);
        } catch (RuntimeException e) {
            log.error("Failed to update token: ", e);
            throw new RememberMeAuthenticationException(
                    "Autologin failed due to data access problem");
        }
        return userDetailsService.loadUserByUsername(token.getUsername());
    }

    @Override
    public void loginFail(HttpServletRequest request, HttpServletResponse response) {
        cancelCookie(request, response);
    }

    @Override
    public void loginSuccess(
            HttpServletRequest request,
            HttpServletResponse response,
            Authentication successfulAuthentication) {
        if (!rememberMeRequested(request)) {
            return;
        }
        String username = successfulAuthentication.getName();
        PersistentRememberMeToken token =
                new PersistentRememberMeToken(
                        username, generateSeriesData(), generateTokenData(), new Date());
        try {
            tokenRepository.createNewToken(token);
            addCookie(token, request, response);
        } catch (RuntimeException e) {
            log.error("Failed to save persistent token ", e);
        }
    }

    @Override
    public void logout(
            HttpServletRequest request,
            HttpServletResponse response,
            Authentication authentication) {
        cancelCookie(request, response);
        if (authentication != null) {
            tokenRepository.removeUserTokens(authentication.getName());
        }
    }

    private boolean rememberMeRequested(HttpServletRequest request) {
        if (alwaysRemember) {
            return true;
        }
        String value = request.getParameter(parameter);
        return value != null
                && (value.equalsIgnoreCase("true")
                        || value.equalsIgnoreCase("on")
                        || value.equalsIgnoreCase("yes")
                        || value.equals("1"));
    }

    private String extractRememberMeCookie(HttpServletRequest request) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) {
            return null;
        }
        for (Cookie cookie : cookies) {
            if (cookieName.equals(cookie.getName())) {
                return cookie.getValue();
            }
        }
        return null;
    }

    private String generateSeriesData() {
        byte[] bytes = new byte[SERIES_LENGTH];
        random.nextBytes(bytes);
        return Base64.getEncoder().encodeToString(bytes);
    }

    private String generateTokenData() {
        byte[] bytes = new byte[TOKEN_LENGTH];
        random.nextBytes(bytes);
        return Base64.getEncoder().encodeToString(bytes);
    }

    static String encodeCookie(String[] tokens) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < tokens.length; i++) {
            sb.append(URLEncoder.encode(tokens[i], StandardCharsets.UTF_8));
            if (i < tokens.length - 1) {
                sb.append(':');
            }
        }
        String value = sb.toString();
        sb =
                new StringBuilder(
                        Base64.getEncoder().encodeToString(value.getBytes(StandardCharsets.UTF_8)));
        while (sb.charAt(sb.length() - 1) == '=') {
            sb.deleteCharAt(sb.length() - 1);
        }
        return sb.toString();
    }

    static String[] decodeCookie(String cookieValue) {
        StringBuilder padded = new StringBuilder(cookieValue);
        for (int j = 0; j < padded.length() % 4; j++) {
            padded.append('=');
        }
        String decoded;
        try {
            decoded =
                    new String(
                            Base64.getDecoder()
                                    .decode(padded.toString().getBytes(StandardCharsets.UTF_8)),
                            StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            throw new InvalidCookieException(
                    "Cookie token was not Base64 encoded; value was '" + cookieValue + "'");
        }
        String[] tokens = decoded.split(":", -1);
        for (int i = 0; i < tokens.length; i++) {
            tokens[i] = URLDecoder.decode(tokens[i], StandardCharsets.UTF_8);
        }
        return tokens;
    }

    private void addCookie(
            PersistentRememberMeToken token,
            HttpServletRequest request,
            HttpServletResponse response) {
        setCookie(
                new String[] {token.getSeries(), token.getTokenValue()},
                tokenValiditySeconds,
                request,
                response);
    }

    private void setCookie(
            String[] tokens, int maxAge, HttpServletRequest request, HttpServletResponse response) {
        Cookie cookie = new Cookie(cookieName, encodeCookie(tokens));
        cookie.setMaxAge(maxAge);
        cookie.setPath(cookiePath(request));
        cookie.setSecure(useSecureCookie != null ? useSecureCookie : request.isSecure());
        cookie.setHttpOnly(true);
        response.addCookie(cookie);
    }

    private void cancelCookie(HttpServletRequest request, HttpServletResponse response) {
        Cookie cookie = new Cookie(cookieName, null);
        cookie.setMaxAge(0);
        cookie.setPath(cookiePath(request));
        cookie.setSecure(useSecureCookie != null ? useSecureCookie : request.isSecure());
        response.addCookie(cookie);
    }

    private static String cookiePath(HttpServletRequest request) {
        String contextPath = request.getContextPath();
        return contextPath.length() > 0 ? contextPath : "/";
    }

    public void setCookieName(String cookieName) {
        this.cookieName = cookieName;
    }

    public void setParameter(String parameter) {
        this.parameter = parameter;
    }

    public void setTokenValiditySeconds(int tokenValiditySeconds) {
        this.tokenValiditySeconds = tokenValiditySeconds;
    }

    public void setUseSecureCookie(boolean useSecureCookie) {
        this.useSecureCookie = useSecureCookie;
    }

    public void setAlwaysRemember(boolean alwaysRemember) {
        this.alwaysRemember = alwaysRemember;
    }
}
