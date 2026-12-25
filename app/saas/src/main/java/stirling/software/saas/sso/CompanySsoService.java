package stirling.software.saas.sso;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import lombok.RequiredArgsConstructor;

import stirling.software.common.model.enumeration.Role;
import stirling.software.common.model.enumeration.TeamRole;
import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.model.TeamMembership;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.AuthenticationType;
import stirling.software.proprietary.security.model.Authority;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.repository.TeamMembershipRepository;
import stirling.software.proprietary.security.repository.TeamRepository;
import stirling.software.saas.config.SupabaseConfigurationProperties;
import stirling.software.saas.procurement.service.EnterpriseEntitlementService;
import stirling.software.saas.repository.SaasTeamExtensionsRepository;
import stirling.software.saas.repository.SupabaseUserRepository;
import stirling.software.saas.security.SignInCache;
import stirling.software.saas.service.SaasTeamExtensionService;

/** Owns the explicit two-login conversion and atomic SSO admission; never merges by email alone. */
@Service
@Profile("saas")
@RequiredArgsConstructor
public class CompanySsoService {
    private final CompanySsoProperties properties;
    private final SupabaseConfigurationProperties supabase;
    private final CompanySsoStore store;
    private final CompanySsoPolicy policy;
    private final SupabaseSamlAdmin admin;
    private final UserRepository users;
    private final SupabaseUserRepository supabaseUsers;
    private final TeamRepository teams;
    private final TeamMembershipRepository memberships;
    private final SaasTeamExtensionsRepository seats;
    private final SaasTeamExtensionService teamExtensions;
    private final EnterpriseEntitlementService enterprise;

    // Present only with Valkey
    @Autowired(required = false)
    private SignInCache signInCache;

    public record Settings(
            boolean available,
            boolean eligible,
            UUID connectionId,
            String providerEntityId,
            boolean active,
            boolean required,
            boolean canChangePolicy,
            int revision,
            boolean tested,
            String testedEmail,
            List<String> discoveryDomains,
            long connectedUserCount,
            String entityId,
            String acsUrl) {}

    public record LoginStart(String attempt, UUID providerId) {}

    public record Completed(boolean active) {}

    /**
     * Reads the current team's setup eligibility without hiding an enforced connection on expiry.
     */
    public Settings settings(Jwt jwt) {
        User user = originalOrAdmitted(jwt, false);
        long teamId = user.getTeam().getId();
        requireLeader(teamId, user);
        boolean eligible = properties.isEnabled() && enterprise.isActive(teamId);
        var connection = store.team(teamId).orElse(null);
        var test = connection == null ? null : connection.test();
        boolean tested = test != null && user.getId().equals(test.leaderId());
        boolean active = connection != null && connection.active();
        String samlBaseUrl = supabase.samlBaseUrl();
        return new Settings(
                properties.isEnabled(),
                eligible,
                connection == null ? null : connection.id(),
                connection == null
                        ? null
                        : store.providerEntityId(connection.providerId()).orElse(null),
                active,
                active && connection.required(),
                eligible && active && CompanySsoClaims.isSaml(jwt),
                connection == null ? 0 : connection.revision(),
                tested,
                tested ? test.email() : null,
                active ? store.discoveryDomains(connection.providerId()) : List.of(),
                active ? store.countConnectedUsers(teamId) : 0,
                samlBaseUrl + "/metadata",
                samlBaseUrl + "/acs");
    }

    /** Serialises configuration changes with activation and invalidates tests of older metadata. */
    @Transactional
    public void save(Jwt jwt, String metadataXml) {
        User user = originalOrAdmitted(jwt, false);
        long teamId = user.getTeam().getId();
        requireEligible(teamId);
        requireLeader(teamId, user);
        var draft = store.reserveDraft(teamId);
        teams.lockById(teamId).orElseThrow();
        store.lockDraft(draft);
        requireEligible(teamId);
        requireLeader(teamId, user);
        String resourceId = "stirling-" + draft.id();
        UUID provider =
                draft.providerId() == null
                        ? store.createdProvider(resourceId).orElse(null)
                        : draft.providerId();
        store.save(draft, admin.save(provider, resourceId, metadataXml));
    }

    /** Staff assign domains in Supabase. A match selects a provider but grants no membership. */
    public UUID discover(String email) {
        if (!properties.isEnabled() || email == null || email.length() > 254)
            throw companyNotFound();
        String address = email.strip();
        if (!address.matches("[^@\\s\\p{Cntrl}]+@[^@\\s\\p{Cntrl}]+")) throw companyNotFound();
        String domain = address.substring(address.indexOf('@') + 1).toLowerCase(Locale.ROOT);
        return store.discover(domain).orElseThrow(CompanySsoService::companyNotFound);
    }

    private static CompanySsoException companyNotFound() {
        return error("COMPANY_NOT_FOUND", "Use the sign-in link from your team leader.");
    }

    /** The unguessable attempt is kept in this browser tab and expires after ten minutes. */
    @Transactional
    public LoginStart start(UUID connectionId, Jwt originalJwt) {
        var connection = connection(connectionId);
        User original =
                originalJwt == null ? null : originalOrAdmitted(originalJwt, connection.active());
        if (original != null) requireMember(connection.teamId(), original);
        if (!connection.active()) {
            requireEligible(connection.teamId());
            if (original == null)
                throw error("CONNECTION_NOT_ACTIVE", "Your team leader is still setting up SSO.");
            requireLeader(connection.teamId(), original);
        }
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        String attempt = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        store.start(
                hash(attempt),
                connection,
                original == null ? null : original.getId(),
                Instant.now());
        return new LoginStart(attempt, connection.providerId());
    }

    /**
     * Admits a fresh SAML session once. Refreshes and retries cannot recreate a removed membership.
     */
    @Transactional
    public Completed complete(String token, Jwt company, Jwt originalJwt) {
        var attempt = store.lockAttempt(hash(token));
        var connection = connection(attempt.connectionId());
        Team team = teams.lockById(connection.teamId()).orElseThrow();
        connection = connection(attempt.connectionId());
        if (!connection.active()) requireEligible(team.getId());
        Instant now = Instant.now();
        if (!now.isBefore(attempt.expiresAt()) || attempt.revision() != connection.revision()) {
            throw error("ATTEMPT_EXPIRED", "Start company sign-in again.");
        }
        var login =
                CompanySsoClaims.saml(company)
                        .orElseThrow(
                                () ->
                                        error(
                                                "WRONG_PROVIDER",
                                                "Use this company's SSO connection."));
        if (!login.providerId().equals(connection.providerId())
                || login.authenticatedAt().isBefore(attempt.createdAt().minusSeconds(5))
                || login.authenticatedAt().isAfter(now.plusSeconds(5))) {
            throw error(
                    "WRONG_PROVIDER", "Start a fresh sign-in with this company's SSO connection.");
        }
        UUID authId = UUID.fromString(company.getSubject());
        UUID sessionId = UUID.fromString(company.getClaimAsString("session_id"));
        if (store.sessionUsed(sessionId))
            throw error("SESSION_ALREADY_USED", "Start a fresh company sign-in.");
        var binding = store.binding(authId).orElse(null);
        if (binding == null) requireStableSubject(authId, connection.providerId());
        Long originalId = attempt.originalUserId();
        if (!connection.active() && (originalId == null || originalJwt == null))
            throw error("SIGN_IN_REQUIRED", "Return to settings and test SSO as the team leader.");
        if (originalId != null && originalJwt == null)
            throw error("REAUTHENTICATE", "Sign in to your existing account again, then retry.");
        if (originalJwt != null) {
            User original = originalOrAdmitted(originalJwt, connection.active());
            requireMember(team.getId(), original);
            if (originalId != null && !originalId.equals(original.getId()))
                throw error("ACCOUNT_MISMATCH", "Use the account that started this connection.");
            originalId = original.getId();
        }
        User user;
        if (binding != null) {
            if (binding.teamId() != team.getId()
                    || (originalId != null && originalId != binding.userId()))
                throw error(
                        "ACCOUNT_MISMATCH",
                        "This company identity is already connected to another account.");
            user = users.findById(binding.userId()).orElseThrow();
            // A former employer can authorize rejoining, but cannot move someone out of another
            // workspace.
            if (user.getTeam() == null
                    || !store.lockWorkspace(user.getId(), user.getTeam().getId())
                    || (!team.getId().equals(user.getTeam().getId())
                            && !teamExtensions.isPersonal(user.getTeam())))
                throw error(
                        "WRONG_TEAM",
                        "Your Stirling account is active in another team. Resolve that membership before rejoining.");
        } else if (originalId != null) {
            user = users.findById(originalId).orElseThrow();
            requireMember(team.getId(), user);
            if (connection.active()) {
                String email = company.getClaimAsString("email");
                if (email == null || email.isBlank() || !email.equalsIgnoreCase(user.getEmail()))
                    throw error(
                            "ACCOUNT_MISMATCH",
                            "Verify the Stirling account that uses your work email.");
            }
            if (store.userBinding(user.getId()).isPresent())
                throw error(
                        "ACCOUNT_MISMATCH",
                        "This account already has a company identity. Contact support.");
        } else {
            if (!connection.active())
                throw error("CONNECTION_NOT_ACTIVE", "Your team leader is still setting up SSO.");
            String email = company.getClaimAsString("email");
            if (email == null || email.isBlank() || email.length() > 254)
                throw error(
                        "EMAIL_REQUIRED",
                        "Ask your company administrator to include your email address in SAML.");
            if (users.findByEmailIgnoreCase(email).isPresent()
                    || users.findByUsernameIgnoreCase(email).isPresent()
                    || users.findBySupabaseId(authId).isPresent()) {
                throw error(
                        "ACCOUNT_CONNECTION_REQUIRED",
                        "Sign in to your existing Stirling account to connect it to company SSO.");
            }
            requireEnterprise(team.getId());
            user = new User();
            user.setUsername(email);
            user.setEmail(email);
            user.setEnabled(true);
            user.setFirstLogin(false);
            user.setAuthenticationType(AuthenticationType.OAUTH2);
            user.setSupabaseId(authId);
            user.setTeam(team);
            user.setRoleName(Role.PRO_USER.getRoleId());
            user.addAuthority(new Authority(Role.PRO_USER.getRoleId(), user));
            user = users.saveAndFlush(user);
        }
        if (!user.isEnabled())
            throw error("ACCOUNT_DISABLED", "Your account is disabled. Contact your team leader.");
        if (!connection.active()) {
            requireLeader(team.getId(), user);
            store.tested(
                    connection,
                    sessionId,
                    new CompanySsoStore.TestResult(
                            user.getId(), authId, company.getClaimAsString("email")));
            store.consume(hash(token));
            return new Completed(false);
        }
        TeamMembership membership =
                memberships.findByTeamIdAndUserId(team.getId(), user.getId()).orElse(null);
        if (membership == null) {
            requireEnterprise(team.getId());
            if (seats.claimEnterpriseSeat(team.getId()) != 1)
                throw error(
                        "ENTERPRISE_REQUIRED",
                        "Active Enterprise access is required to join this team.");
            membership = new TeamMembership();
            membership.setTeam(team);
            membership.setUser(user);
            membership.setRole(TeamRole.MEMBER);
            membership.setInvitedAt(LocalDateTime.now());
            membership.setAcceptedAt(LocalDateTime.now());
            membership = memberships.saveAndFlush(membership);
            user.getAuthorities().stream()
                    .filter(a -> Role.USER.getRoleId().equals(a.getAuthority()))
                    .forEach(a -> a.setAuthority(Role.PRO_USER.getRoleId()));
            if (Role.PRO_USER.getRoleId().equals(user.getRolesAsString()))
                user.setRoleName(Role.PRO_USER.getRoleId());
        }
        user.setTeam(team);
        users.saveAndFlush(user);
        if (binding == null) store.bind(authId, user.getId(), team.getId());
        store.admit(sessionId, user.getId(), team.getId(), membership.getMembershipId());
        store.consume(hash(token));
        return new Completed(true);
    }

    /**
     * Confirms the exact test displayed to this leader. The test session itself never gains access.
     */
    @Transactional
    public void activate(Jwt jwt, UUID connectionId, int revision) {
        User user = originalOrAdmitted(jwt, false);
        var connection = leaderConnection(user, connectionId, revision);
        var test = connection.test();
        if (connection.active() || test == null || !user.getId().equals(test.leaderId()))
            throw error("TEST_REQUIRED", "Test SSO with your own account before enabling it.");
        var binding = store.userBinding(user.getId());
        if (binding.isEmpty()) {
            requireStableSubject(test.authId(), connection.providerId());
            if (store.binding(test.authId()).isPresent())
                throw error("ACCOUNT_MISMATCH", "This work account is already linked.");
            store.bind(test.authId(), user.getId(), connection.teamId());
        } else if (!binding.get().authId().equals(test.authId())
                || binding.get().teamId() != connection.teamId()) {
            throw error("ACCOUNT_MISMATCH", "This account already has a company identity.");
        }
        teamExtensions.setPersonal(user.getTeam(), false);
        store.activate(connection);
    }

    private void requireStableSubject(UUID authId, UUID providerId) {
        if (!store.hasNonEmailSubject(authId, providerId))
            throw error(
                    "PERSISTENT_NAME_ID_REQUIRED",
                    "Ask your administrator to use a persistent NameID and send your email as a separate claim.");
    }

    /** Both policy changes require a leader signed in through the live connection. */
    @Transactional
    public void setRequired(Jwt jwt, UUID connectionId, int revision, boolean required) {
        if (!CompanySsoClaims.isSaml(jwt))
            throw error(
                    "SSO_LOGIN_REQUIRED",
                    "Sign in with company SSO to change the team's sign-in policy.");
        User user = originalOrAdmitted(jwt, false);
        var connection = leaderConnection(user, connectionId, revision);
        if (!connection.active() || connection.required() == required)
            throw error("CONNECTION_CHANGED", "Reload your SSO settings.");
        store.setRequired(connection, required);
        forgetSignIns(connection.teamId());
    }

    /** Members signed in without SSO are refused from now on, not when their copy expires. */
    private void forgetSignIns(long teamId) {
        if (signInCache == null) return;
        List<Long> members =
                memberships.findByTeamId(teamId).stream().map(m -> m.getUser().getId()).toList();
        TransactionSynchronizationManager.registerSynchronization(
                new TransactionSynchronization() {
                    @Override
                    public void afterCommit() {
                        members.forEach(signInCache::userChanged);
                    }
                });
    }

    private CompanySsoStore.Connection leaderConnection(
            User user, UUID connectionId, int revision) {
        Team team = teams.lockById(user.getTeam().getId()).orElseThrow();
        requireEligible(team.getId());
        requireLeader(team.getId(), user);
        return store.team(team.getId())
                .filter(c -> c.id().equals(connectionId) && c.revision() == revision)
                .orElseThrow(() -> error("CONNECTION_CHANGED", "Reload your SSO settings."));
    }

    private User originalOrAdmitted(Jwt jwt, boolean linkingExistingMember) {
        if (jwt == null || Boolean.TRUE.equals(jwt.getClaimAsBoolean("is_anonymous")))
            throw error("SIGN_IN_REQUIRED", "Sign in to your existing Stirling account.");
        if (linkingExistingMember && !CompanySsoClaims.hasRecentPrimaryLogin(jwt, Instant.now()))
            throw error("REAUTHENTICATE", "Sign in to your existing account again, then retry.");
        User user =
                CompanySsoClaims.isSaml(jwt)
                        ? policy.resolve(jwt).orElseThrow()
                        : supabaseUsers
                                .findLinkedUser(UUID.fromString(jwt.getSubject()))
                                .orElseThrow(
                                        () ->
                                                error(
                                                        "ACCOUNT_NOT_FOUND",
                                                        "Sign in to your existing Stirling account first."));
        if (!user.isEnabled() || user.getTeam() == null)
            throw error("ACCOUNT_DISABLED", "Your account has no active team. Contact support.");
        return user;
    }

    private CompanySsoStore.Connection connection(UUID id) {
        if (!properties.isEnabled()) throw error("SSO_UNAVAILABLE", "Company SSO is unavailable.");
        return store.connection(id).orElseThrow(CompanySsoService::companyNotFound);
    }

    private void requireEligible(long teamId) {
        if (!properties.isEnabled()) throw error("SSO_UNAVAILABLE", "Company SSO is unavailable.");
        requireEnterprise(teamId);
    }

    private void requireEnterprise(long teamId) {
        if (!enterprise.isActive(teamId))
            throw error(
                    "ENTERPRISE_REQUIRED",
                    "An active Enterprise plan or trial is required to set up SSO or join this team."
                            + " Existing members can still sign in with company SSO.");
    }

    private TeamMembership requireMember(long teamId, User user) {
        if (user.getTeam() == null || user.getTeam().getId() != teamId)
            throw error("WRONG_TEAM", "Connect an existing account that belongs to this team.");
        return memberships
                .findByTeamIdAndUserId(teamId, user.getId())
                .orElseThrow(
                        () ->
                                error(
                                        "WRONG_TEAM",
                                        "Connect an existing account that belongs to this team."));
    }

    private void requireLeader(long teamId, User user) {
        if (!requireMember(teamId, user).isLeader())
            throw error("LEADER_REQUIRED", "Only a team leader can configure SSO.");
    }

    private static String hash(String token) {
        if (token == null || !token.matches("[A-Za-z0-9_-]{43}"))
            throw error("ATTEMPT_EXPIRED", "Start company sign-in again.");
        try {
            return HexFormat.of()
                    .formatHex(
                            MessageDigest.getInstance("SHA-256")
                                    .digest(token.getBytes(StandardCharsets.US_ASCII)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static CompanySsoException error(String code, String message) {
        return new CompanySsoException(code, message);
    }
}
