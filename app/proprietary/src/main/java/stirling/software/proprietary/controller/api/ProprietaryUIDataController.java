package stirling.software.proprietary.controller.api;

import static stirling.software.common.util.ProviderUtils.validateProvider;

import java.time.Instant;
import java.time.LocalDateTime;
import java.util.*;
import java.util.stream.Collectors;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestPath;

import jakarta.annotation.security.RolesAllowed;
import jakarta.inject.Named;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;

import lombok.Data;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.ApplicationProperties.Security;
import stirling.software.common.model.ApplicationProperties.Security.OAUTH2;
import stirling.software.common.model.ApplicationProperties.Security.OAUTH2.Client;
import stirling.software.common.model.ApplicationProperties.Security.SAML2;
import stirling.software.common.model.FileInfo;
import stirling.software.common.model.enumeration.Role;
import stirling.software.common.model.enumeration.TeamRole;
import stirling.software.common.model.oauth2.GitHubProvider;
import stirling.software.common.model.oauth2.GoogleProvider;
import stirling.software.common.model.oauth2.KeycloakProvider;
import stirling.software.common.security.Authentication;
import stirling.software.common.security.OAuth2User;
import stirling.software.common.security.PreAuthorize;
import stirling.software.common.security.UserDetails;
import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.access.service.ResourceAccessService;
import stirling.software.proprietary.audit.AuditEventType;
import stirling.software.proprietary.audit.AuditLevel;
import stirling.software.proprietary.config.AuditConfigurationProperties;
import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.model.TeamMembership;
import stirling.software.proprietary.model.dto.TeamWithUserCountDTO;
import stirling.software.proprietary.repository.PersistentAuditEventRepository;
import stirling.software.proprietary.security.config.EnterpriseEndpoint;
import stirling.software.proprietary.security.database.repository.SessionRepository;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.Authority;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.model.dto.AdminUserSummary;
import stirling.software.proprietary.security.repository.InviteTokenRepository;
import stirling.software.proprietary.security.repository.TeamMembershipRepository;
import stirling.software.proprietary.security.repository.TeamRepository;
import stirling.software.proprietary.security.saml2.CustomSaml2AuthenticatedPrincipal;
import stirling.software.proprietary.security.service.DatabaseServiceInterface;
import stirling.software.proprietary.security.service.LoginAttemptService;
import stirling.software.proprietary.security.service.MfaService;
import stirling.software.proprietary.security.service.TeamService;
import stirling.software.proprietary.security.session.SessionPersistentRegistry;
import stirling.software.proprietary.security.util.RedirectBaseUrl;
import stirling.software.proprietary.service.UserLicenseSettingsService;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

@Slf4j
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/proprietary/ui-data")
@Tag(
        name = "Proprietary UI Data",
        description =
                """
                Enterprise user interface data services for commercial deployments and advanced business features.

                This endpoint group provides enhanced data services for commercial and enterprise features,
                supporting advanced business workflows and professional-grade functionality.

                Common use cases:
                • Enterprise-grade dashboards, multi-tenant deployment, and business intelligence
                • Organizational hierarchy management and commercial feature licensing
                • Professional support integration and advanced workflow automation

                Business applications:
                • ERP integration, CRM development, and executive reporting dashboards
                • Multi-subsidiary management, professional service delivery, and compliance interfaces

                Operational scenarios:
                • Large-scale deployment management and white-label solution development
                • Advanced system integration and commercial feature rollout

                Target users: Enterprise administrators, business analysts, and organizations utilizing
                commercial features and advanced business capabilities.
                """)
public class ProprietaryUIDataController {

    private final ApplicationProperties applicationProperties;
    private final AuditConfigurationProperties auditConfig;
    private final SessionPersistentRegistry sessionPersistentRegistry;
    private final UserRepository userRepository;
    private final TeamRepository teamRepository;
    private final TeamMembershipRepository teamMembershipRepository;
    private final SessionRepository sessionRepository;
    private final DatabaseServiceInterface databaseService;
    private final boolean runningEE;
    private final ObjectMapper objectMapper;
    private final UserLicenseSettingsService licenseSettingsService;
    private final PersistentAuditEventRepository auditRepository;
    private final MfaService mfaService;
    private final LoginAttemptService loginAttemptService;
    private final ResourceAccessService resourceAccessService;
    private final InviteTokenRepository inviteTokenRepository;
    private final stirling.software.proprietary.service.OrgOwnerService orgOwnerService;

    public ProprietaryUIDataController(
            ApplicationProperties applicationProperties,
            AuditConfigurationProperties auditConfig,
            SessionPersistentRegistry sessionPersistentRegistry,
            UserRepository userRepository,
            TeamRepository teamRepository,
            TeamMembershipRepository teamMembershipRepository,
            SessionRepository sessionRepository,
            DatabaseServiceInterface databaseService,
            ObjectMapper objectMapper,
            @Named("runningEE") boolean runningEE,
            UserLicenseSettingsService licenseSettingsService,
            PersistentAuditEventRepository auditRepository,
            MfaService mfaService,
            LoginAttemptService loginAttemptService,
            ResourceAccessService resourceAccessService,
            InviteTokenRepository inviteTokenRepository,
            stirling.software.proprietary.service.OrgOwnerService orgOwnerService) {
        this.orgOwnerService = orgOwnerService;
        this.applicationProperties = applicationProperties;
        this.auditConfig = auditConfig;
        this.sessionPersistentRegistry = sessionPersistentRegistry;
        this.userRepository = userRepository;
        this.teamRepository = teamRepository;
        this.teamMembershipRepository = teamMembershipRepository;
        this.sessionRepository = sessionRepository;
        this.databaseService = databaseService;
        this.objectMapper = objectMapper;
        this.runningEE = runningEE;
        this.licenseSettingsService = licenseSettingsService;
        this.auditRepository = auditRepository;
        this.mfaService = mfaService;
        this.loginAttemptService = loginAttemptService;
        this.resourceAccessService = resourceAccessService;
        this.inviteTokenRepository = inviteTokenRepository;
    }

    /**
     * Base URL for the SAML login link: security.saml2.redirectBaseUrl, then system.backendUrl,
     * then http://localhost:8080 for development.
     */
    private String getBackendBaseUrl() {
        return RedirectBaseUrl.overrideOr(
                        applicationProperties.getSecurity().getSaml2().getRedirectBaseUrl(),
                        applicationProperties.getSystem().getBackendUrl())
                .orElse("http://localhost:8080");
    }

    @GET
    @Path("/audit-dashboard")
    @RolesAllowed({"ROLE_ADMIN"})
    @EnterpriseEndpoint
    @Operation(summary = "Get audit dashboard data")
    public ResponseEntity<AuditDashboardData> getAuditDashboardData() {
        AuditDashboardData data = new AuditDashboardData();
        data.setAuditEnabled(auditConfig.isEnabled());
        data.setAuditLevel(auditConfig.getAuditLevel());
        data.setAuditLevelInt(auditConfig.getLevel());
        data.setRetentionDays(auditConfig.getRetentionDays());
        data.setAuditLevels(AuditLevel.values());
        data.setAuditEventTypes(AuditEventType.values());
        // Metadata capture settings (independent flags)
        data.setCaptureFileHash(auditConfig.isCaptureFileHash());
        data.setCapturePdfAuthor(auditConfig.isCapturePdfAuthor());
        data.setCaptureOperationResults(auditConfig.isCaptureOperationResults());
        // pdfMetadataEnabled: true if any metadata flag is enabled (file hash or PDF author)
        data.setPdfMetadataEnabled(
                auditConfig.isCaptureFileHash() || auditConfig.isCapturePdfAuthor());

        return ResponseEntity.ok(data);
    }

    @GET
    @Path("/login")
    @Operation(summary = "Get login page data")
    public ResponseEntity<LoginData> getLoginData() {
        LoginData data = new LoginData();
        Map<String, String> providerList = new HashMap<>();
        Security securityProps = applicationProperties.getSecurity();

        // Add enableLogin flag so frontend doesn't need to call /app-config
        data.setEnableLogin(securityProps.isEnableLogin());
        data.setSsoAutoLogin(applicationProperties.getSecurity().isSsoAutoLogin());

        // Check if this is first-time setup with default credentials
        // The isFirstLogin flag captures: default username/password usage and unchanged state
        boolean isFirstTimeSetup = false;
        boolean showDefaultCredentials = false;

        // Count real users, excluding the internal API user.
        long userCount = userRepository.countByUsernameNot(Role.INTERNAL_API_USER.getRoleId());

        if (userCount == 0) {
            isFirstTimeSetup = true;
            showDefaultCredentials = true;
        } else if (userCount == 1) {
            Optional<User> adminUser = userRepository.findByUsernameIgnoreCase("admin");

            if (adminUser.isPresent() && Boolean.TRUE.equals(adminUser.get().getIsFirstLogin())) {
                isFirstTimeSetup = true;
                showDefaultCredentials = true;
            }
        }

        data.setFirstTimeSetup(isFirstTimeSetup);
        data.setShowDefaultCredentials(showDefaultCredentials);
        data.setDefaultSignIn(
                showDefaultCredentials && !applicationProperties.getSystem().isSetupCompleted());

        OAUTH2 oauth = securityProps.getOauth2();

        // Only add OAuth2 providers if loginMethod allows it
        if (oauth != null
                && oauth.getEnabled()
                && securityProps.isOauth2Active()) { // This checks loginMethod
            if (oauth.isSettingsValid()) {
                String firstChar = String.valueOf(oauth.getProvider().charAt(0));
                String clientName =
                        oauth.getProvider().replaceFirst(firstChar, firstChar.toUpperCase());
                providerList.put("/oauth2/authorization/" + oauth.getProvider(), clientName);
            }

            Client client = oauth.getClient();
            if (client != null) {
                GoogleProvider google = client.getGoogle();
                if (validateProvider(google)) {
                    providerList.put(
                            "/oauth2/authorization/" + google.getName(), google.getClientName());
                }

                GitHubProvider github = client.getGithub();
                if (validateProvider(github)) {
                    providerList.put(
                            "/oauth2/authorization/" + github.getName(), github.getClientName());
                }

                KeycloakProvider keycloak = client.getKeycloak();
                if (validateProvider(keycloak)) {
                    providerList.put(
                            "/oauth2/authorization/" + keycloak.getName(),
                            keycloak.getClientName());
                }
            }
        }

        SAML2 saml2 = securityProps.getSaml2();
        // Only add SAML2 providers if loginMethod allows it
        if (securityProps.isSaml2Active() && licenseSettingsService.hasPaidLicense()) {
            String samlIdp = saml2.getProvider();
            String saml2AuthenticationPath = "/saml2/authenticate/" + saml2.getRegistrationId();

            // For SAML, we need to use the backend URL directly, not a relative path
            // This ensures Spring Security generates the correct ACS URL
            String backendUrl = getBackendBaseUrl();
            String fullSamlPath = backendUrl + saml2AuthenticationPath;

            providerList.put(fullSamlPath, samlIdp + " (SAML 2)");
        }

        // Remove null entries
        providerList
                .entrySet()
                .removeIf(entry -> entry.getKey() == null || entry.getValue() == null);

        data.setProviderList(providerList);
        data.setLoginMethod(securityProps.getLoginMethod());
        data.setAltLogin(!providerList.isEmpty() && securityProps.isAltLogin());

        // Add language configuration for login page
        data.setLanguages(applicationProperties.getUi().getLanguages());
        data.setDefaultLocale(applicationProperties.getSystem().getDefaultLocale());

        return ResponseEntity.ok(data);
    }

    @GET
    @Path("/admin-settings")
    @RolesAllowed({"ROLE_ADMIN"})
    @Operation(summary = "Get admin settings data")
    public ResponseEntity<AdminSettingsData> getAdminSettingsData() {
        Authentication authentication =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        List<User> allUsers = userRepository.findAllWithTeamAndAuthorities();
        Map<String, String> roleDetails = Role.getAllRoleDetails();

        // Drop the internal API user and internal-team members; the roster never shows them.
        boolean hasInternalApiUser = false;
        List<User> visibleUsers = new ArrayList<>(allUsers.size());
        for (User user : allUsers) {
            if (user == null) {
                continue;
            }
            if (isInternalApiUser(user)) {
                hasInternalApiUser = true;
                continue;
            }
            if (user.getTeam() != null
                    && TeamService.INTERNAL_TEAM_NAME.equals(user.getTeam().getName())) {
                continue;
            }
            visibleUsers.add(user);
        }
        if (hasInternalApiUser) {
            roleDetails.remove(Role.INTERNAL_API_USER.getRoleId());
        }

        // All users' settings in one query (mfaSecret masked).
        Map<Long, Map<String, String>> settingsByUserId =
                loadSettingsByUserId(visibleUsers.stream().map(User::getId).toList());

        // Active = any non-expired session within the inactivity window; expiry is left to
        // SessionScheduled.
        int maxInactiveInterval = sessionPersistentRegistry.getMaxInactiveInterval();
        Instant activeCutoff = Instant.now().minusSeconds(maxInactiveInterval);
        Map<String, Instant> lastRequestByPrincipal = new HashMap<>();
        for (Object[] row : sessionRepository.findLatestRequestPerPrincipal()) {
            if (row[0] != null) {
                lastRequestByPrincipal.put((String) row[0], (Instant) row[1]);
            }
        }
        Set<String> activePrincipals =
                new HashSet<>(sessionRepository.findActivePrincipalsSince(activeCutoff));

        Map<String, Boolean> userSessions = new HashMap<>();
        Map<String, Date> userLastRequest = new HashMap<>();
        Map<String, Map<String, String>> userSettings = new HashMap<>();
        int activeUsers = 0;
        int disabledUsers = 0;
        for (User user : visibleUsers) {
            String username = user.getUsername();
            boolean hasActiveSession = activePrincipals.contains(username);
            Instant lastRequest = lastRequestByPrincipal.get(username);
            userSessions.put(username, hasActiveSession);
            userLastRequest.put(
                    username, lastRequest != null ? Date.from(lastRequest) : new Date(0));
            userSettings.put(username, maskSecrets(settingsByUserId.get(user.getId())));
            if (hasActiveSession) activeUsers++;
            if (!user.isEnabled()) disabledUsers++;
        }

        // Sort users by active status and last request date
        List<User> sortedUsers =
                visibleUsers.stream()
                        .sorted(
                                (u1, u2) -> {
                                    boolean u1Active = userSessions.get(u1.getUsername());
                                    boolean u2Active = userSessions.get(u2.getUsername());
                                    if (u1Active && !u2Active) return -1;
                                    if (!u1Active && u2Active) return 1;

                                    Date u1LastRequest =
                                            userLastRequest.getOrDefault(
                                                    u1.getUsername(), new Date(0));
                                    Date u2LastRequest =
                                            userLastRequest.getOrDefault(
                                                    u2.getUsername(), new Date(0));
                                    return u2LastRequest.compareTo(u1LastRequest);
                                })
                        .toList();

        List<Team> allTeams =
                teamRepository.findAll().stream()
                        .filter(team -> !TeamService.INTERNAL_TEAM_NAME.equals(team.getName()))
                        .toList();

        // Calculate license limits
        int maxAllowedUsers = licenseSettingsService.calculateMaxAllowedUsers();
        long availableSlots = licenseSettingsService.getAvailableUserSlots();
        int grandfatheredCount = licenseSettingsService.getDisplayGrandfatheredCount();
        int licenseMaxUsers = licenseSettingsService.getSettings().getLicenseMaxUsers();
        boolean premiumEnabled = licenseSettingsService.hasPaidLicense();
        long pendingInvites = inviteTokenRepository.countActiveInvites(LocalDateTime.now());

        // Resolve portal access for the whole roster. The teamLead display flag counts a
        // LEADER membership on any team (mirrors /me), but the portal default policy only
        // admits leaders of their own active team, so the bulk check gets the narrower set.
        List<TeamMembership> leaderMemberships =
                teamMembershipRepository.findByRoleFetchingUserAndTeam(TeamRole.LEADER);
        Set<Long> leaderUserIds =
                leaderMemberships.stream()
                        .map(row -> row.getUser().getId())
                        .collect(Collectors.toSet());
        Set<Long> activeTeamLeaderUserIds =
                leaderMemberships.stream()
                        .filter(
                                row ->
                                        row.getUser().getTeam() != null
                                                && row.getTeam()
                                                        .getId()
                                                        .equals(row.getUser().getTeam().getId()))
                        .map(row -> row.getUser().getId())
                        .collect(Collectors.toSet());
        Set<Long> portalAccessUserIds =
                resourceAccessService.usersWithPortalAccess(sortedUsers, activeTeamLeaderUserIds);
        Long ownerId = orgOwnerService.ownerId().orElse(null);
        List<AdminUserSummary> userSummaries =
                sortedUsers.stream()
                        .map(
                                user -> {
                                    AdminUserSummary summary =
                                            convertUserToSummary(
                                                    user, leaderUserIds, portalAccessUserIds);
                                    summary.setOrgOwner(
                                            java.util.Objects.equals(ownerId, user.getId()));
                                    return summary;
                                })
                        .toList();

        AdminSettingsData data = new AdminSettingsData();
        data.setUsers(userSummaries);
        data.setCurrentUsername(authentication.getName());
        data.setRoleDetails(roleDetails);
        data.setUserSessions(userSessions);
        data.setUserLastRequest(userLastRequest);
        data.setTotalUsers(visibleUsers.size());
        data.setActiveUsers(activeUsers);
        data.setDisabledUsers(disabledUsers);
        data.setTeams(allTeams);
        data.setMaxPaidUsers(applicationProperties.getPremium().getMaxUsers());
        data.setMaxAllowedUsers(maxAllowedUsers);
        data.setAvailableSlots(availableSlots);
        data.setGrandfatheredUserCount(grandfatheredCount);
        data.setLicenseMaxUsers(licenseMaxUsers);
        // Read straight off the verified licence rather than the settings row: these are display
        // fields, repopulated on every licence check, and not worth a schema change.
        data.setServerQuantity(applicationProperties.getPremium().getServerQuantity());
        data.setUserBlockSize(applicationProperties.getPremium().getUserBlockSize());
        data.setPendingInvites(pendingInvites);
        data.setPremiumEnabled(premiumEnabled);
        data.setMailEnabled(applicationProperties.getMail().isEnabled());
        // Email invites need the invites toggle AND SMTP on; matches the inviteUsers precondition.
        data.setEmailInvitesEnabled(
                applicationProperties.getMail().isEnableInvites()
                        && applicationProperties.getMail().isEnabled());
        data.setUserSettings(userSettings);
        data.setLockedUsers(loginAttemptService.getAllBlockedUsers());

        return ResponseEntity.ok(data);
    }

    @GET
    @Path("/account")
    @PreAuthorize(
            "!@principalPolicy.isInternalApiUser(authentication) && !hasAuthority('ROLE_DEMO_USER')")
    @Operation(summary = "Get account page data")
    public ResponseEntity<AccountData> getAccountData() {
        Authentication authentication =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        if (authentication == null || !authentication.isAuthenticated()) {
            return ResponseEntity.status(401).build();
        }

        Object principal = authentication.getPrincipal();
        String username = null;
        boolean isOAuth2Login = false;
        boolean isSaml2Login = false;

        if (principal instanceof UserDetails detailsUser) {
            username = detailsUser.getUsername();
        } else if (principal instanceof OAuth2User oAuth2User) {
            username = oAuth2User.getName();
            isOAuth2Login = true;
        } else if (principal instanceof CustomSaml2AuthenticatedPrincipal saml2User) {
            username = saml2User.name();
            isSaml2Login = true;
        }

        if (username == null) {
            return ResponseEntity.status(401).build();
        }

        Optional<User> user = userRepository.findByUsernameIgnoreCaseWithSettings(username);
        if (user.isEmpty()) {
            return ResponseEntity.status(404).build();
        }

        String settingsJson;
        try {
            settingsJson = objectMapper.writeValueAsString(maskSecrets(user.get().getSettings()));
        } catch (JacksonException e) {
            log.error("Error converting settings map", e);
            return ResponseEntity.status(500).build();
        }

        AccountData data = new AccountData();
        data.setUsername(username);
        data.setRole(user.get().getRolesAsString());
        data.setSettings(settingsJson);
        data.setChangeCredsFlag(user.get().isFirstLogin() || user.get().isForcePasswordChange());
        data.setOAuth2Login(isOAuth2Login);
        data.setSaml2Login(isSaml2Login);
        data.setMfaEnabled(mfaService.isMfaEnabled(user.get()));
        data.setMfaRequired(mfaService.isMfaRequired(user.get()));

        return ResponseEntity.ok(data);
    }

    @GET
    @Path("/teams")
    @RolesAllowed({"ROLE_ADMIN"})
    @Operation(summary = "Get teams list data")
    public ResponseEntity<TeamsData> getTeamsData() {
        List<TeamWithUserCountDTO> allTeamsWithCounts = teamRepository.findAllTeamsWithUserCount();
        List<TeamWithUserCountDTO> teamsWithCounts =
                allTeamsWithCounts.stream()
                        .filter(team -> !TeamService.INTERNAL_TEAM_NAME.equals(team.getName()))
                        .toList();

        List<Object[]> teamActivities = sessionRepository.findLatestActivityByTeam();
        Map<Long, Date> teamLastRequest = new HashMap<>();
        for (Object[] result : teamActivities) {
            Long teamId = (Long) result[0];
            Instant instant = (Instant) result[1];
            Date lastActivity = instant != null ? Date.from(instant) : null;
            teamLastRequest.put(teamId, lastActivity);
        }

        Map<Long, List<String>> teamOwners = new HashMap<>();
        for (TeamMembership row :
                teamMembershipRepository.findByRoleFetchingUserAndTeam(TeamRole.LEADER)) {
            teamOwners
                    .computeIfAbsent(row.getTeam().getId(), id -> new ArrayList<>())
                    .add(row.getUser().getUsername());
        }

        TeamsData data = new TeamsData();
        data.setTeamsWithCounts(teamsWithCounts);
        data.setTeamLastRequest(teamLastRequest);
        data.setTeamOwners(teamOwners);

        return ResponseEntity.ok(data);
    }

    @GET
    @Path("/teams/{id}")
    @RolesAllowed({"ROLE_ADMIN"})
    @Operation(summary = "Get team details data")
    public ResponseEntity<TeamDetailsData> getTeamDetailsData(@RestPath Long id) {
        Team team =
                teamRepository
                        .findById(id)
                        .orElseThrow(() -> new RuntimeException("Team not found"));

        if (TeamService.INTERNAL_TEAM_NAME.equals(team.getName())) {
            return ResponseEntity.status(403).build();
        }

        List<User> teamUsers = userRepository.findAllByTeamId(id);
        // Fetch authorities + team for the available-users list.
        List<User> allUsers = userRepository.findAllWithTeamAndAuthorities();
        List<User> availableUsers =
                allUsers.stream()
                        .filter(
                                user ->
                                        (user.getTeam() == null
                                                        || !user.getTeam().getId().equals(id))
                                                && (user.getTeam() == null
                                                        || !TeamService.INTERNAL_TEAM_NAME.equals(
                                                                user.getTeam().getName())))
                        .toList();

        List<Object[]> userSessions = sessionRepository.findLatestSessionByTeamId(id);
        Map<String, Date> userLastRequest = new HashMap<>();
        for (Object[] result : userSessions) {
            String username = (String) result[0];
            Instant instant = (Instant) result[1];
            Date lastRequest = instant != null ? Date.from(instant) : null;
            userLastRequest.put(username, lastRequest);
        }

        Set<Long> ownerUserIds =
                teamMembershipRepository.findByTeamIdAndRole(id, TeamRole.LEADER).stream()
                        .map(row -> row.getUser().getId())
                        .collect(Collectors.toSet());

        TeamDetailsData data = new TeamDetailsData();
        data.setTeam(team);
        data.setTeamUsers(teamUsers);
        data.setAvailableUsers(availableUsers);
        data.setUserLastRequest(userLastRequest);
        data.setOwnerUserIds(ownerUserIds);

        return ResponseEntity.ok(data);
    }

    @GET
    @Path("/database")
    @RolesAllowed({"ROLE_ADMIN"})
    @Operation(summary = "Get database management data")
    public ResponseEntity<DatabaseData> getDatabaseData() {
        List<FileInfo> backupList = databaseService.getBackupList();
        String dbVersion = databaseService.getH2Version();
        boolean isVersionUnknown = "Unknown".equalsIgnoreCase(dbVersion);

        DatabaseData data = new DatabaseData();
        data.setBackupFiles(backupList);
        data.setDatabaseVersion(dbVersion);
        data.setVersionUnknown(isVersionUnknown);

        return ResponseEntity.ok(data);
    }

    /** Whether the user holds the internal-API authority (never shown in the roster). */
    private boolean isInternalApiUser(User user) {
        for (Authority authority : user.getAuthorities()) {
            if (Role.INTERNAL_API_USER.getRoleId().equals(authority.getAuthority())) {
                return true;
            }
        }
        return false;
    }

    /** Assemble per-user settings maps from the flat (id, key, value) rows of one bulk query. */
    private Map<Long, Map<String, String>> loadSettingsByUserId(List<Long> userIds) {
        Map<Long, Map<String, String>> byUser = new HashMap<>();
        if (userIds.isEmpty()) {
            return byUser;
        }
        for (Object[] row : userRepository.findSettingsByUserIds(userIds)) {
            byUser.computeIfAbsent((Long) row[0], id -> new HashMap<>())
                    .put((String) row[1], (String) row[2]);
        }
        return byUser;
    }

    /** Copy a settings map with mfaSecret masked; null-safe. */
    private Map<String, String> maskSecrets(Map<String, String> settings) {
        Map<String, String> copy = settings != null ? new HashMap<>(settings) : new HashMap<>();
        if (copy.containsKey("mfaSecret")) {
            copy.put("mfaSecret", "********");
        }
        return copy;
    }

    /**
     * Convert a User to AdminUserSummary (excludes sensitive fields); portal access is passed in.
     */
    private AdminUserSummary convertUserToSummary(
            User user, Set<Long> leaderUserIds, Set<Long> portalAccessUserIds) {
        AdminUserSummary summary = new AdminUserSummary();
        summary.setId(user.getId());
        summary.setTeamLead(leaderUserIds.contains(user.getId()));
        // Portal access (same policy /me uses).
        summary.setPortalAccess(portalAccessUserIds.contains(user.getId()));
        summary.setUsername(user.getUsername());
        summary.setEmail(user.getEmail());
        summary.setSupabaseId(
                user.getSupabaseId() == null ? null : user.getSupabaseId().toString());
        summary.setRoleName(user.getRoleName());
        summary.setRolesAsString(user.getRolesAsString());
        summary.setEnabled(user.isEnabled());
        summary.setIsFirstLogin(user.isFirstLogin());
        summary.setAuthenticationType(user.getAuthenticationType());
        summary.setCreatedAt(user.getCreatedAt());
        summary.setUpdatedAt(user.getUpdatedAt());

        // Map team if present
        if (user.getTeam() != null) {
            AdminUserSummary.TeamSummary teamSummary = new AdminUserSummary.TeamSummary();
            teamSummary.setId(user.getTeam().getId());
            teamSummary.setName(user.getTeam().getName());
            summary.setTeam(teamSummary);
        }

        return summary;
    }

    // Data classes
    @Data
    public static class AuditDashboardData {
        private boolean auditEnabled;
        private AuditLevel auditLevel;
        private int auditLevelInt;
        private int retentionDays;
        private AuditLevel[] auditLevels;
        private AuditEventType[] auditEventTypes;
        private boolean pdfMetadataEnabled;
        private boolean captureFileHash;
        private boolean capturePdfAuthor;
        private boolean captureOperationResults;
    }

    @Data
    public static class LoginData {
        private Boolean enableLogin;
        private boolean ssoAutoLogin;
        private Map<String, String> providerList;
        private String loginMethod;
        private boolean altLogin;
        private boolean firstTimeSetup;
        private boolean showDefaultCredentials;

        /** Login may sign in as the default admin: only before setup, while that login works. */
        private boolean defaultSignIn;

        private List<String> languages;
        private String defaultLocale;
    }

    @Data
    public static class AdminSettingsData {
        private List<AdminUserSummary> users;
        private String currentUsername;
        private Map<String, String> roleDetails;
        private Map<String, Boolean> userSessions;
        private Map<String, Date> userLastRequest;
        private int totalUsers;
        private int activeUsers;
        private int disabledUsers;
        private List<Team> teams;
        private int maxPaidUsers;
        private int maxAllowedUsers;
        private long availableSlots;
        private int grandfatheredUserCount;
        private int licenseMaxUsers;

        /**
         * Capacity breakdown for the People page: how many servers the licence covers and how many
         * users each grants. Both 0 on a licence issued before the cap, in which case the UI has
         * only {@code maxAllowedUsers} to show.
         */
        private int serverQuantity;

        private int userBlockSize;

        /**
         * Invites issued but not yet redeemed. They hold a slot the same way a disabled account
         * does, so the capacity UI can show what is consuming the limit and offer a way to reclaim
         * it before asking anyone to pay.
         */
        private long pendingInvites;

        private boolean premiumEnabled;
        private boolean mailEnabled;
        private boolean emailInvitesEnabled;
        private Map<String, Map<String, String>> userSettings;
        private List<String> lockedUsers;
    }

    @Data
    public static class AccountData {
        private String username;
        private String role;
        private String settings;
        private boolean changeCredsFlag;
        private boolean oAuth2Login;
        private boolean saml2Login;
        private boolean mfaEnabled;
        private boolean mfaRequired;
    }

    @Data
    public static class TeamsData {
        private List<TeamWithUserCountDTO> teamsWithCounts;
        private Map<Long, Date> teamLastRequest;
        private Map<Long, List<String>> teamOwners;
    }

    @Data
    public static class TeamDetailsData {
        private Team team;
        private List<User> teamUsers;
        private List<User> availableUsers;
        private Map<String, Date> userLastRequest;
        private Set<Long> ownerUserIds;
    }

    @Data
    public static class DatabaseData {
        private List<FileInfo> backupFiles;
        private String databaseVersion;
        private boolean versionUnknown;
    }
}
