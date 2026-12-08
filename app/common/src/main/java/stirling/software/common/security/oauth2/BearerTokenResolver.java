package stirling.software.common.security.oauth2;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

import jakarta.servlet.http.HttpServletRequest;

import stirling.software.common.security.OAuth2AuthenticationException;
import stirling.software.common.security.OAuth2Error;

/** Spring's {@code DefaultBearerTokenResolver}, header only (its default). */
@FunctionalInterface
public interface BearerTokenResolver {

    Pattern AUTHORIZATION_PATTERN =
            Pattern.compile("^Bearer (?<token>[a-zA-Z0-9-._~+/]+=*)$", Pattern.CASE_INSENSITIVE);

    String resolve(HttpServletRequest request);

    static BearerTokenResolver header() {
        return request -> {
            String authorization = request.getHeader("Authorization");
            if (authorization == null || !authorization.regionMatches(true, 0, "bearer", 0, 6)) {
                return null;
            }
            Matcher matcher = AUTHORIZATION_PATTERN.matcher(authorization);
            if (!matcher.matches()) {
                throw new OAuth2AuthenticationException(
                        new OAuth2Error(
                                "invalid_token",
                                "Bearer token is malformed",
                                "https://tools.ietf.org/html/rfc6750#section-3.1"));
            }
            return matcher.group("token");
        };
    }
}
