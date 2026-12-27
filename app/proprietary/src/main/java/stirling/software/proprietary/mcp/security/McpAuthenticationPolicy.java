package stirling.software.proprietary.mcp.security;

import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

/** Deployment-specific identity binding and account restrictions applied before MCP tool access. */
public interface McpAuthenticationPolicy {
    /**
     * Binds a validated MCP token to its canonical user or throws AccessDeniedException. Return a
     * JWT authentication only when its bearer token is also trusted by the local tool API.
     */
    Authentication bindJwt(JwtAuthenticationToken authentication);
}
