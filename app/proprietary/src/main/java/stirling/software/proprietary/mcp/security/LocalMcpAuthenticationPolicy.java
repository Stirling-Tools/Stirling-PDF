package stirling.software.proprietary.mcp.security;

import java.util.Optional;
import java.util.UUID;

import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.security.model.AuthenticationType;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.service.SaveUserRequest;
import stirling.software.proprietary.security.service.UserService;

/** Self-hosted MCP uses the configured username claim and optional existing-account requirement. */
@Slf4j
final class LocalMcpAuthenticationPolicy implements McpAuthenticationPolicy {
    /** A colon is invalid in Stirling usernames, keeping unchecked claims outside real accounts. */
    static final String UNBOUND_PREFIX = "mcp-unbound:";

    private final UserService users;
    private final String usernameClaim;
    private final boolean requireExistingAccount;
    private final boolean autoProvisionUsers;
    private final boolean matchUnlinkedByUsername;

    LocalMcpAuthenticationPolicy(UserService users, ApplicationProperties.Mcp.Auth settings) {
        this.users = users;
        boolean builtin = "builtin".equalsIgnoreCase(settings.getMode());
        String claim = builtin ? "sub" : settings.getUsernameClaim();
        this.usernameClaim = claim == null || claim.isBlank() ? "sub" : claim;
        this.requireExistingAccount = builtin || settings.isRequireExistingAccount();
        this.autoProvisionUsers = !builtin && settings.isAutoProvisionUsers();
        this.matchUnlinkedByUsername = settings.isMatchUnlinkedByUsername();
    }

    @Override
    public Authentication bindJwt(JwtAuthenticationToken authentication) {
        var jwt = authentication.getToken();
        if (Boolean.TRUE.equals(jwt.getClaimAsBoolean("is_anonymous"))) {
            throw new AccessDeniedException(
                    "Guest sessions can't connect apps. Sign in to Stirling PDF with your"
                            + " account, then connect again.");
        }
        String username = jwt.getClaimAsString(usernameClaim);
        if (username == null || username.isBlank()) {
            throw new AccessDeniedException(
                    "Token is missing the '"
                            + usernameClaim
                            + "' claim used to map to a Stirling user.");
        }
        String boundUsername = UNBOUND_PREFIX + username;
        if (requireExistingAccount) {
            Optional<User> account = bySupabaseId(jwt.getSubject());
            if (account.isEmpty() && matchUnlinkedByUsername) {
                // A name linked to another subject belongs to someone else, even if email is
                // reused.
                account =
                        users.findByUsernameIgnoreCase(username)
                                .filter(u -> u.getSupabaseId() == null);
            }
            if (account.isEmpty() && autoProvisionUsers) {
                account = autoProvision(username);
            }
            if (account.isEmpty() || !account.get().isEnabled()) {
                log.warn(
                        "MCP access denied: no enabled Stirling account matches {}={}",
                        usernameClaim,
                        sanitizeForLog(username));
                throw new AccessDeniedException(denialMessage(username, account.isPresent()));
            }
            boundUsername = account.get().getUsername();
        }
        var bound =
                new UsernamePasswordAuthenticationToken(
                        boundUsername, null, authentication.getAuthorities());
        bound.setDetails(authentication.getDetails());
        return bound;
    }

    @Override
    public void assertApiKeyAccess(User user) {}

    private Optional<User> bySupabaseId(String subject) {
        if (subject == null) return Optional.empty();
        try {
            return users.findBySupabaseId(UUID.fromString(subject));
        } catch (IllegalArgumentException e) {
            return Optional.empty();
        }
    }

    private String denialMessage(String username, boolean accountExists) {
        String prefix =
                "No enabled Stirling account matches "
                        + usernameClaim
                        + "='"
                        + sanitizeForLog(username)
                        + "'.";
        if (accountExists) return prefix + " The account exists but is disabled.";
        return prefix
                + " Create that user, point mcp.auth.username-claim at a claim that matches an"
                + " existing username, or enable mcp.auth.auto-provision-users.";
    }

    /** A valid IdP token cannot grant MCP access until an admin enables the new account. */
    private Optional<User> autoProvision(String username) {
        try {
            if (!users.isUsernameValid(username)) {
                log.warn(
                        "MCP auto-provision skipped: '{}' is not a valid Stirling username",
                        sanitizeForLog(username));
                return Optional.empty();
            }
            users.saveUserCore(
                    SaveUserRequest.builder()
                            .username(username)
                            .authenticationType(AuthenticationType.SSO)
                            .enabled(false)
                            .build());
            log.info(
                    "MCP auto-provisioned disabled account for '{}'; an admin must enable it",
                    sanitizeForLog(username));
            return users.findByUsernameIgnoreCase(username);
        } catch (Exception e) {
            log.warn("MCP auto-provision failed for '{}'", sanitizeForLog(username), e);
            return Optional.empty();
        }
    }

    private static String sanitizeForLog(String value) {
        return value == null ? null : value.replace('\r', ' ').replace('\n', ' ');
    }
}
