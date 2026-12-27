package stirling.software.saas.sso;

import java.util.UUID;

import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.stereotype.Component;

import stirling.software.common.model.enumeration.Role;
import stirling.software.proprietary.mcp.security.McpAuthenticationPolicy;
import stirling.software.proprietary.security.model.User;
import stirling.software.saas.repository.SupabaseUserRepository;
import stirling.software.saas.security.EnhancedJwtAuthenticationToken;

/** Binds Supabase MCP grants and browser sessions to the canonical Stirling account. */
@Component
@Profile("saas")
@ConditionalOnProperty(name = "mcp.enabled", havingValue = "true")
public class SaasMcpAuthenticationPolicy implements McpAuthenticationPolicy {
    private final JwtDecoder supabaseDecoder;
    private final SupabaseUserRepository users;
    private final CompanySsoPolicy companySso;

    public SaasMcpAuthenticationPolicy(
            @Qualifier("supabaseMcpDecoder") JwtDecoder supabaseDecoder,
            SupabaseUserRepository users,
            CompanySsoPolicy companySso) {
        this.supabaseDecoder = supabaseDecoder;
        this.users = users;
        this.companySso = companySso;
    }

    @Override
    public Authentication bindJwt(JwtAuthenticationToken authentication) {
        try {
            // MCP may trust another issuer; only the application's Supabase decoder can authorize
            // a SaaS identity, regardless of configurable username claims or account-binding flags.
            Jwt jwt = supabaseDecoder.decode(authentication.getToken().getTokenValue());
            boolean saml = CompanySsoClaims.isSaml(jwt);
            if (!"authenticated".equals(jwt.getClaimAsString("role"))
                    || jwt.getAudience() == null
                    || jwt.getAudience().isEmpty()
                    || (saml && !jwt.getAudience().contains("authenticated"))
                    || Boolean.TRUE.equals(jwt.getClaimAsBoolean("is_anonymous"))
                    || jwt.getSubject() == null
                    || jwt.getClaimAsString("session_id") == null) {
                throw denied();
            }
            UUID authId = UUID.fromString(jwt.getSubject());
            UUID.fromString(jwt.getClaimAsString("session_id"));
            String clientId = jwt.getClaimAsString("client_id");
            boolean connectedApp = clientId != null && !clientId.isBlank();
            var company = connectedApp ? companySso.resolveMcpClient(jwt) : companySso.resolve(jwt);
            User user =
                    company.orElseGet(
                            () ->
                                    users.findLinkedUser(authId)
                                            .orElseThrow(SaasMcpAuthenticationPolicy::denied));
            if (!user.isEnabled()) throw denied();
            if (!connectedApp && company.isEmpty()) companySso.assertAccess(user, jwt);
            if (!saml || connectedApp) {
                // OAuth grants are scoped to MCP and must never be forwarded to the web API.
                String username = user.getUsername();
                if (username == null
                        || username.isBlank()
                        || "anonymousUser".equals(username)
                        || Role.INTERNAL_API_USER.getRoleId().equalsIgnoreCase(username))
                    throw denied();
                var bound =
                        UsernamePasswordAuthenticationToken.authenticated(
                                username, null, authentication.getAuthorities());
                bound.setDetails(authentication.getDetails());
                return bound;
            }
            var bound =
                    new EnhancedJwtAuthenticationToken(
                            jwt,
                            authentication.getAuthorities(),
                            user.getUsername(),
                            user.getSupabaseId().toString(),
                            user);
            bound.setDetails(authentication.getDetails());
            return bound;
        } catch (CompanySsoException e) {
            throw new AccessDeniedException(e.getMessage(), e);
        } catch (JwtException | IllegalArgumentException e) {
            throw denied();
        }
    }

    private static AccessDeniedException denied() {
        return new AccessDeniedException(
                "MCP access requires an enabled Stirling account and a valid Supabase user session.");
    }
}
