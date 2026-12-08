package stirling.software.proprietary.security.controller.api;

import java.io.IOException;
import java.security.Principal;
import java.sql.SQLException;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.RestPath;

import jakarta.annotation.security.RolesAllowed;
import jakarta.mail.MessagingException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.transaction.Transactional;
import jakarta.validation.constraints.NotNull;
import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.core.Context;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.OptionalBean;
import stirling.software.common.configuration.Environment;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.api.security.UserSummaryDTO;
import stirling.software.common.model.enumeration.Role;
import stirling.software.common.model.exception.UnsupportedProviderException;
import stirling.software.common.security.Authentication;
import stirling.software.common.security.OAuth2User;
import stirling.software.common.security.PreAuthorize;
import stirling.software.common.security.SessionInformation;
import stirling.software.common.security.UserDetails;
import stirling.software.common.security.web.SecurityContextLogoutHandler;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.audit.AuditEventType;
import stirling.software.proprietary.audit.AuditLevel;
import stirling.software.proprietary.audit.Audited;
import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.AuthenticationType;
import stirling.software.proprietary.security.model.LoginLandingView;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.model.api.user.UpdateLoginLandingView;
import stirling.software.proprietary.security.model.api.user.UsernameAndPass;
import stirling.software.proprietary.security.repository.TeamRepository;
import stirling.software.proprietary.security.saml2.CustomSaml2AuthenticatedPrincipal;
import stirling.software.proprietary.security.service.EmailService;
import stirling.software.proprietary.security.service.LoginAttemptService;
import stirling.software.proprietary.security.service.LoginLandingService;
import stirling.software.proprietary.security.service.SaveUserRequest;
import stirling.software.proprietary.security.service.TeamMembershipService;
import stirling.software.proprietary.security.service.TeamService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.security.session.SessionPersistentRegistry;
import stirling.software.proprietary.security.util.EmailAddresses;
import stirling.software.proprietary.service.UserLicenseSettingsService;

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/user")
@Tag(
        name = "User",
        description =
                """
                User management and authentication services for multi-user and enterprise environments.

                This endpoint group provides user lifecycle management capabilities for organizations
                deploying Stirling PDF in multi-user scenarios.

                Common use cases:
                • Employee onboarding/offboarding and corporate access control
                • Department-based permissions, regulatory compliance, and SSO integration
                • Multi-tenant deployment and guest user access management

                Business applications:
                • Enterprise IAM integration, security governance, and cost allocation
                • Compliance reporting, workflow management, and partner collaboration

                Operational scenarios:
                • Large-scale provisioning, automated HR integration, and emergency access
                • User migration and self-service profile maintenance

                Target users: IT administrators, HR departments, and organizations requiring
                structured user management and enterprise identity integration.
                """)
@Slf4j
@RequiredArgsConstructor
public class UserController {

    private static final String LOGIN_MESSAGETYPE_CREDSUPDATED = "/login?messageType=credsUpdated";
    private final UserService userService;
    private final SessionPersistentRegistry sessionRegistry;
    private final ApplicationProperties applicationProperties;
    private final TeamRepository teamRepository;
    private final UserRepository userRepository;
    @OptionalBean private final Optional<EmailService> emailService;
    private final UserLicenseSettingsService licenseSettingsService;
    private final LoginAttemptService loginAttemptService;
    private final TeamMembershipService teamMembershipService;
    private final stirling.software.proprietary.service.OrgOwnerService orgOwnerService;
    private final LoginLandingService loginLandingService;
    private final Environment environment;

    @PreAuthorize("!hasAuthority('ROLE_DEMO_USER')")
    @POST
    @Path("/register")
    public ResponseEntity<?> register(UsernameAndPass usernameAndPass)
            throws SQLException, UnsupportedProviderException {
        String username = usernameAndPass.getUsername();
        String password = usernameAndPass.getPassword();
        try {
            log.debug("Registration attempt for user: {}", username);

            if (userService.usernameExistsIgnoreCase(username)) {
                log.warn("Registration failed: username already exists: {}", username);
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", "User already exists"));
            }

            if (!userService.isUsernameValid(username)) {
                log.warn("Registration failed: invalid username format: {}", username);
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", "Invalid username format"));
            }

            if (password == null || password.isEmpty()) {
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", "Password is required"));
            }

            if (licenseSettingsService.wouldExceedLimit(1)) {
                long availableSlots = licenseSettingsService.getAvailableUserSlots();
                int maxAllowed = licenseSettingsService.calculateMaxAllowedUsers();
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(
                                Map.of(
                                        "error",
                                        "Maximum number of users reached. Allowed: "
                                                + maxAllowed
                                                + ", Available slots: "
                                                + availableSlots));
            }
            Team team =
                    teamRepository
                            .findFirstByNameOrderByIdAsc(TeamService.DEFAULT_TEAM_NAME)
                            .orElse(null);
            SaveUserRequest.Builder builder =
                    SaveUserRequest.builder()
                            .username(username)
                            .password(password)
                            .team(team)
                            .enabled(false);
            User user = userService.saveUserCore(builder.build());

            log.info("User registered successfully: {}", username);

            return ResponseEntity.status(HttpStatus.CREATED)
                    .body(
                            Map.of(
                                    "user",
                                    buildUserResponse(user),
                                    "message",
                                    "Account created successfully. Please log in."));

        } catch (IllegalArgumentException e) {
            log.error("Registration validation error: {}", e.getMessage());
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", e.getMessage()));
        } catch (Exception e) {
            log.error("Registration error for user: {}", username, e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Registration failed: " + e.getMessage()));
        }
    }

    /**
     * Helper method to build user response object
     *
     * @param user User entity
     * @return Map containing user information
     */
    private Map<String, Object> buildUserResponse(User user) {
        Map<String, Object> userMap = new HashMap<>();
        userMap.put("id", user.getId());
        userMap.put("email", user.getUsername()); // Use username as email
        userMap.put("username", user.getUsername());
        userMap.put("role", user.getRolesAsString());
        userMap.put("enabled", user.isEnabled());

        // Add metadata for OAuth compatibility
        Map<String, Object> appMetadata = new HashMap<>();
        appMetadata.put("provider", user.getAuthenticationType()); // Default to email provider
        userMap.put("app_metadata", appMetadata);

        return userMap;
    }

    @PreAuthorize("@principalPolicy.isHumanUser(authentication) && !hasAuthority('ROLE_DEMO_USER')")
    @POST
    @Path("/change-username")
    @Audited(type = AuditEventType.USER_PROFILE_UPDATE, level = AuditLevel.BASIC)
    public ResponseEntity<?> changeUsername(
            @NotNull @RestForm("currentPasswordChangeUsername") String currentPassword,
            @NotNull @RestForm String newUsername,
            @Context HttpServletRequest request,
            @Context HttpServletResponse response)
            throws IOException, SQLException, UnsupportedProviderException {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        if (!userService.isUsernameValid(newUsername)) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "invalidUsername", "message", "Invalid username format"));
        }
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "notAuthenticated", "message", "User not authenticated"));
        }
        // The username MUST be unique when renaming
        Optional<User> userOpt = userService.findByUsername(principal.getName());
        if (userOpt == null || userOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "userNotFound", "message", "User not found"));
        }
        User user = userOpt.get();
        if (user.getUsername().equals(newUsername)) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(Map.of("error", "usernameExists", "message", "Username already in use"));
        }
        if (!userService.isPasswordCorrect(user, currentPassword)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "incorrectPassword", "message", "Incorrect password"));
        }
        // Most account lookups match usernames case-insensitively and fail once two rows match,
        // so a case variant of another account's name (including the internal API user) is taken.
        if (userService.isUsernameTakenByOtherUser(newUsername, user.getId())) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(Map.of("error", "usernameExists", "message", "Username already in use"));
        }
        if (newUsername != null && !newUsername.isEmpty()) {
            try {
                userService.changeUsername(user, newUsername);
            } catch (IllegalArgumentException e) {
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(
                                Map.of(
                                        "error",
                                        "invalidUsername",
                                        "message",
                                        "Invalid username format"));
            }
        }
        // Logout using Spring's utility
        new SecurityContextLogoutHandler().logout(request, response, null);
        return ResponseEntity.ok(
                Map.of(
                        "message",
                        "credsUpdated",
                        "description",
                        "Username changed successfully. Please log in again."));
    }

    @PreAuthorize("@principalPolicy.isHumanUser(authentication) && !hasAuthority('ROLE_DEMO_USER')")
    @POST
    @Path("/change-password-on-login")
    @Audited(type = AuditEventType.USER_PROFILE_UPDATE, level = AuditLevel.BASIC)
    public ResponseEntity<?> changePasswordOnLogin(
            @NotNull @RestForm String currentPassword,
            @NotNull @RestForm String newPassword,
            @NotNull @RestForm String confirmPassword,
            @Context HttpServletRequest request,
            @Context HttpServletResponse response)
            throws SQLException, UnsupportedProviderException {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "notAuthenticated", "message", "User not authenticated"));
        }
        Optional<User> userOpt = userService.findByUsernameIgnoreCase(principal.getName());
        if (userOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "userNotFound", "message", "User not found"));
        }

        if (currentPassword == null
                || currentPassword.isEmpty()
                || newPassword == null
                || newPassword.isEmpty()
                || confirmPassword == null
                || confirmPassword.isEmpty()) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(
                            Map.of(
                                    "error",
                                    "missingParameters",
                                    "message",
                                    "Current password, new password, and confirmation are"
                                            + " required"));
        }

        if (!newPassword.equals(confirmPassword)) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(
                            Map.of(
                                    "error",
                                    "passwordMismatch",
                                    "message",
                                    "New password and confirmation do not match"));
        }

        if (newPassword.equals(currentPassword)) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(
                            Map.of(
                                    "error",
                                    "passwordUnchanged",
                                    "message",
                                    "New password must be different from the current password"));
        }

        User user = userOpt.get();
        if (!userService.isPasswordCorrect(user, currentPassword)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "incorrectPassword", "message", "Incorrect password"));
        }
        // Set flags before changing password so they're saved together
        user.setForcePasswordChange(false);
        userService.changePassword(user, newPassword);
        userService.changeFirstUse(user, false);
        // Logout using Spring's utility
        new SecurityContextLogoutHandler().logout(request, response, null);
        return ResponseEntity.ok(
                Map.of(
                        "message",
                        "credsUpdated",
                        "description",
                        "Password changed successfully. Please log in again."));
    }

    @PreAuthorize("@principalPolicy.isHumanUser(authentication) && !hasAuthority('ROLE_DEMO_USER')")
    @POST
    @Path("/change-password")
    @Audited(type = AuditEventType.USER_PROFILE_UPDATE, level = AuditLevel.BASIC)
    public ResponseEntity<?> changePassword(
            @NotNull @RestForm String currentPassword,
            @NotNull @RestForm String newPassword,
            @Context HttpServletRequest request,
            @Context HttpServletResponse response)
            throws SQLException, UnsupportedProviderException {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "notAuthenticated", "message", "User not authenticated"));
        }
        Optional<User> userOpt = userService.findByUsernameIgnoreCase(principal.getName());
        if (userOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "userNotFound", "message", "User not found"));
        }
        User user = userOpt.get();
        if (!userService.isPasswordCorrect(user, currentPassword)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "incorrectPassword", "message", "Incorrect password"));
        }
        userService.changePassword(user, newPassword);
        // The login page signs in with the default login until first login ends; left set, every
        // visit would count a failed attempt until this account locked.
        if (Boolean.TRUE.equals(user.getIsFirstLogin())) {
            userService.changeFirstUse(user, false);
        }
        // Logout using Spring's utility
        new SecurityContextLogoutHandler().logout(request, response, null);
        return ResponseEntity.ok(
                Map.of(
                        "message",
                        "credsUpdated",
                        "description",
                        "Password changed successfully. Please log in again."));
    }

    @PreAuthorize("@principalPolicy.isHumanUser(authentication) && !hasAuthority('ROLE_DEMO_USER')")
    @POST
    @Path("/updateUserSettings")
    /**
     * Updates the user settings based on the provided JSON payload.
     *
     * @param updates A map containing the settings to update. The expected structure is:
     *     <ul>
     *       <li><b>emailNotifications</b> (optional): "true" or "false" - Enable or disable email
     *           notifications.
     *       <li><b>theme</b> (optional): "light" or "dark" - Set the user's preferred theme.
     *       <li><b>language</b> (optional): A string representing the preferred language (e.g.,
     *           "en", "fr").
     *     </ul>
     *     Keys not listed above will be ignored.
     * @param principal The currently authenticated user.
     * @return A ResponseEntity with success or error information.
     * @throws SQLException If a database error occurs.
     * @throws UnsupportedProviderException If the operation is not supported for the user's
     *     provider.
     */
    public ResponseEntity<?> updateUserSettings(Map<String, String> updates)
            throws SQLException, UnsupportedProviderException {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        log.debug("Processed updates: {}", updates);
        // Assuming you have a method in userService to update the settings for a user
        userService.updateUserSettings(principal.getName(), updates);
        return ResponseEntity.ok(Map.of("message", "Settings updated successfully"));
    }

    @PreAuthorize("!hasAuthority('ROLE_DEMO_USER')")
    @POST
    @Path("/login-landing-view")
    public ResponseEntity<?> updateLoginLandingView(UpdateLoginLandingView request)
            throws SQLException, UnsupportedProviderException {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "Not authenticated"));
        }
        Optional<LoginLandingView> view = LoginLandingView.parse(request.getLoginLandingView());
        if (view.isEmpty()) {
            return ResponseEntity.badRequest()
                    .body(Map.of("error", "loginLandingView must be one of: editor, processor"));
        }
        loginLandingService.setLandingView(principal.getName(), view.get());
        return ResponseEntity.ok(Map.of("loginLandingView", view.get().value()));
    }

    @RolesAllowed({"ROLE_ADMIN"})
    @POST
    @Path("/admin/saveUser")
    public ResponseEntity<?> saveUser(
            @NotNull @RestForm String username,
            @RestForm String password,
            @NotNull @RestForm String role,
            @RestForm Long teamId,
            @NotNull @RestForm String authType,
            @RestForm @DefaultValue("false") boolean forceChange,
            @RestForm @DefaultValue("false") boolean forceMFA)
            throws IllegalArgumentException, SQLException, UnsupportedProviderException {
        if (!userService.isUsernameValid(username)) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(
                            Map.of(
                                    "error",
                                    "Invalid username format. Username must be 3-50 characters."));
        }
        if (licenseSettingsService.wouldExceedLimit(1)) {
            long availableSlots = licenseSettingsService.getAvailableUserSlots();
            int maxAllowed = licenseSettingsService.calculateMaxAllowedUsers();
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(
                            Map.of(
                                    "error",
                                    "Maximum number of users reached. Allowed: "
                                            + maxAllowed
                                            + ", Available slots: "
                                            + availableSlots));
        }
        Optional<User> userOpt = userService.findByUsernameIgnoreCase(username);
        User user = null;
        if (userOpt.isPresent()) {
            user = userOpt.get();
            if (user.getUsername().equalsIgnoreCase(username)) {
                return ResponseEntity.status(HttpStatus.CONFLICT)
                        .body(Map.of("error", "Username already exists."));
            }
        }
        if (userService.usernameExistsIgnoreCase(username)) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(Map.of("error", "Username already exists."));
        }
        try {
            // Validate the role
            Role roleEnum = Role.fromString(role);
            if (roleEnum == Role.INTERNAL_API_USER) {
                // If the role is INTERNAL_API_USER, reject the request
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", "Cannot assign INTERNAL_API_USER role."));
            }
        } catch (IllegalArgumentException e) {
            // If the role ID is not valid, return error
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "Invalid role specified."));
        }

        // Use teamId if provided, otherwise use default team
        Long effectiveTeamId = teamId;
        if (effectiveTeamId == null) {
            Team defaultTeam =
                    teamRepository
                            .findFirstByNameOrderByIdAsc(TeamService.DEFAULT_TEAM_NAME)
                            .orElse(null);
            if (defaultTeam != null) {
                effectiveTeamId = defaultTeam.getId();
            }
        } else {
            // Check if the selected team is Internal - prevent assigning to it
            Team selectedTeam = teamRepository.findById(effectiveTeamId).orElse(null);
            if (selectedTeam != null
                    && TeamService.INTERNAL_TEAM_NAME.equals(selectedTeam.getName())) {
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", "Cannot assign users to Internal team."));
            }
        }

        SaveUserRequest.Builder builder =
                SaveUserRequest.builder().username(username).teamId(effectiveTeamId).role(role);

        AuthenticationType requestedAuthType;
        if ("SSO".equalsIgnoreCase(authType)) {
            requestedAuthType = AuthenticationType.OAUTH2;
        } else {
            try {
                requestedAuthType = AuthenticationType.valueOf(authType.toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException e) {
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", "Invalid authentication type specified."));
            }
        }
        builder.authenticationType(requestedAuthType);

        if (requestedAuthType == AuthenticationType.WEB) {
            if (password == null || password.isBlank()) {
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", "Password is required."));
            }
            if (password.length() < 6) {
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", "Password must be at least 6 characters."));
            }
            builder.password(password).firstLogin(forceChange).requireMfa(forceMFA);
        }
        userService.saveUserCore(builder.build());
        return ResponseEntity.ok(Map.of("message", "User created successfully"));
    }

    @RolesAllowed({"ROLE_ADMIN"})
    @POST
    @Path("/admin/inviteUsers")
    public ResponseEntity<?> inviteUsers(
            @NotNull @RestForm String emails,
            @RestForm @DefaultValue("ROLE_USER") String role,
            @RestForm Long teamId,
            @Context HttpServletRequest request)
            throws SQLException, UnsupportedProviderException {

        // Check if email invites are enabled
        if (!applicationProperties.getMail().isEnableInvites()) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "Email invites are not enabled"));
        }

        // Check if email service is available
        if (!emailService.isPresent()) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(
                            Map.of(
                                    "error",
                                    "Email service is not configured. Please configure SMTP"
                                            + " settings."));
        }

        // Parse comma-separated email addresses
        String[] emailArray = emails.split(",");
        if (emailArray.length == 0) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "At least one email address is required"));
        }

        // Check license limits
        if (licenseSettingsService.wouldExceedLimit(emailArray.length)) {
            long availableSlots = licenseSettingsService.getAvailableUserSlots();
            int maxAllowed = licenseSettingsService.calculateMaxAllowedUsers();
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(
                            Map.of(
                                    "error",
                                    "Not enough user slots available. Allowed: "
                                            + maxAllowed
                                            + ", Available: "
                                            + availableSlots
                                            + ", Requested: "
                                            + emailArray.length));
        }

        // Validate role
        try {
            Role roleEnum = Role.fromString(role);
            if (roleEnum == Role.INTERNAL_API_USER) {
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", "Cannot assign INTERNAL_API_USER role"));
            }
        } catch (IllegalArgumentException e) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "Invalid role specified"));
        }

        // Determine team
        Long effectiveTeamId = teamId;
        if (effectiveTeamId == null) {
            Team defaultTeam =
                    teamRepository
                            .findFirstByNameOrderByIdAsc(TeamService.DEFAULT_TEAM_NAME)
                            .orElse(null);
            if (defaultTeam != null) {
                effectiveTeamId = defaultTeam.getId();
            }
        } else {
            Team selectedTeam = teamRepository.findById(effectiveTeamId).orElse(null);
            if (selectedTeam != null
                    && TeamService.INTERNAL_TEAM_NAME.equals(selectedTeam.getName())) {
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", "Cannot assign users to Internal team"));
            }
        }

        // Build login URL
        String loginUrl = buildLoginUrl(request);

        int successCount = 0;
        int failureCount = 0;
        StringBuilder errors = new StringBuilder();

        // Process each email
        for (String email : emailArray) {
            email = email.trim();
            if (email.isEmpty()) {
                continue;
            }

            InviteResult result = processEmailInvite(email, effectiveTeamId, role, loginUrl);
            if (result.isSuccess()) {
                successCount++;
            } else {
                failureCount++;
                errors.append(result.getErrorMessage()).append("; ");
            }
        }

        Map<String, Object> response = new HashMap<>();
        response.put("successCount", successCount);
        response.put("failureCount", failureCount);

        if (failureCount > 0) {
            response.put("errors", errors.toString());
        }

        if (successCount > 0) {
            response.put("message", successCount + " user(s) invited successfully");
            return ResponseEntity.ok(response);
        } else {
            response.put("error", "Failed to invite any users");
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(response);
        }
    }

    @RolesAllowed({"ROLE_ADMIN"})
    @POST
    @Path("/admin/changeRole")
    @Transactional
    public ResponseEntity<?> changeRole(
            @NotNull @RestForm String username,
            @NotNull @RestForm String role,
            @RestForm Long teamId)
            throws SQLException, UnsupportedProviderException {
        Authentication authentication =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        Optional<User> userOpt = userService.findByUsernameIgnoreCase(username);
        if (!userOpt.isPresent()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "User not found."));
        }
        if (!userService.usernameExistsIgnoreCase(username)) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "User not found."));
        }
        // Get the currently authenticated username
        String currentUsername = authentication.getName();
        // Check if the provided username matches the current session's username
        if (currentUsername.equalsIgnoreCase(username)) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "Cannot change your own role."));
        }
        try {
            // Validate the role
            Role roleEnum = Role.fromString(role);
            if (roleEnum == Role.INTERNAL_API_USER) {
                // If the role is INTERNAL_API_USER, reject the request
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", "Cannot assign INTERNAL_API_USER role."));
            }
        } catch (IllegalArgumentException e) {
            // If the role ID is not valid, return error
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "Invalid role specified."));
        }
        User user = userOpt.get();

        // Update the team if a teamId is provided
        if (teamId != null) {
            Team team = teamRepository.findById(teamId).orElse(null);
            if (team != null) {
                // Prevent assigning to Internal team
                if (TeamService.INTERNAL_TEAM_NAME.equals(team.getName())) {
                    return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                            .body(Map.of("error", "Cannot assign users to Internal team."));
                }

                // Prevent moving users from Internal team
                if (user.getTeam() != null
                        && TeamService.INTERNAL_TEAM_NAME.equals(user.getTeam().getName())) {
                    return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                            .body(Map.of("error", "Cannot move users from Internal team."));
                }

                user.setTeam(team);
                userRepository.save(user);
                teamMembershipService.syncMembership(user);
            }
        }

        userService.changeRole(user, role);
        return ResponseEntity.ok(Map.of("message", "User role updated successfully"));
    }

    @RolesAllowed({"ROLE_ADMIN"})
    @POST
    @Path("/admin/changePasswordForUser")
    public ResponseEntity<?> changePasswordForUser(
            @NotNull @RestForm String username,
            @RestForm String newPassword,
            @RestForm @DefaultValue("false") boolean generateRandom,
            @RestForm @DefaultValue("false") boolean sendEmail,
            @RestForm @DefaultValue("false") boolean includePassword,
            @RestForm @DefaultValue("false") boolean forcePasswordChange,
            @Context HttpServletRequest request)
            throws SQLException, UnsupportedProviderException, MessagingException {
        Authentication authentication =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        Optional<User> userOpt = userService.findByUsernameIgnoreCase(username);
        if (userOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "User not found."));
        }

        String currentUsername = authentication.getName();
        if (currentUsername.equalsIgnoreCase(username)) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "Cannot change your own password."));
        }

        User user = userOpt.get();

        String finalPassword = newPassword;
        if (generateRandom) {
            finalPassword = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        }

        if (finalPassword == null || finalPassword.trim().isEmpty()) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "New password is required."));
        }

        // Set force password change flag before changing password so both are saved together
        user.setForcePasswordChange(forcePasswordChange);
        userService.changePassword(user, finalPassword);

        // Invalidate all active sessions to force reauthentication
        userService.invalidateUserSessions(username);

        if (sendEmail) {
            if (emailService.isEmpty() || !applicationProperties.getMail().isEnabled()) {
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", "Email is not configured."));
            }

            String userEmail = user.getUsername();
            // Check if username is a valid email format
            if (userEmail == null || userEmail.isBlank() || !userEmail.contains("@")) {
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(
                                Map.of(
                                        "error",
                                        "User's email is not a valid email address. Notifications"
                                                + " are disabled."));
            }

            String loginUrl = buildLoginUrl(request);
            emailService
                    .get()
                    .sendPasswordChangedNotification(
                            userEmail,
                            user.getUsername(),
                            includePassword ? finalPassword : null,
                            loginUrl);
        }

        return ResponseEntity.ok(Map.of("message", "User password updated successfully"));
    }

    @RolesAllowed({"ROLE_ADMIN"})
    @POST
    @Path("/admin/changeUserEnabled/{username}")
    public ResponseEntity<?> changeUserEnabled(
            @RestPath String username, @NotNull @RestForm Boolean enabled)
            throws SQLException, UnsupportedProviderException {
        Authentication authentication =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        Optional<User> userOpt = userService.findByUsernameIgnoreCase(username);
        if (userOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "User not found."));
        }
        if (!userService.usernameExistsIgnoreCase(username)) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "User not found."));
        }
        // Get the currently authenticated username
        String currentUsername = authentication.getName();
        // Check if the provided username matches the current session's username
        if (currentUsername.equalsIgnoreCase(username)) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "Cannot disable your own account."));
        }
        User user = userOpt.get();
        userService.changeUserEnabled(user, enabled);
        if (!enabled) {
            // Invalidate all sessions if the user is being disabled
            List<Object> principals = sessionRegistry.getAllPrincipals();
            String userNameP = "";
            for (Object principal : principals) {
                List<SessionInformation> sessionsInformation =
                        sessionRegistry.getAllSessions(principal, false);
                switch (principal) {
                    case null -> {}
                    case UserDetails detailsUser -> userNameP = detailsUser.getUsername();
                    case OAuth2User oAuth2User -> userNameP = oAuth2User.getName();
                    case CustomSaml2AuthenticatedPrincipal saml2User ->
                            userNameP = saml2User.name();
                    case String stringUser -> userNameP = stringUser;
                    default -> {}
                }
                if (userNameP.equalsIgnoreCase(username)) {
                    for (SessionInformation sessionInfo : sessionsInformation) {
                        sessionRegistry.expireSession(sessionInfo.getSessionId());
                    }
                }
            }
        }
        return ResponseEntity.ok(
                Map.of("message", "User " + (enabled ? "enabled" : "disabled") + " successfully"));
    }

    @RolesAllowed({"ROLE_ADMIN"})
    @POST
    @Path("/admin/unlockUser/{username}")
    @Audited(type = AuditEventType.SETTINGS_CHANGED, level = AuditLevel.BASIC)
    public ResponseEntity<?> unlockUser(@RestPath String username) {
        loginAttemptService.resetAttempts(username);
        return ResponseEntity.ok(Map.of("message", "User account unlocked successfully"));
    }

    @RolesAllowed({"ROLE_ADMIN"})
    @Transactional
    @POST
    @Path("/admin/deleteUser/{username}")
    @Audited(type = AuditEventType.USER_PROFILE_UPDATE, level = AuditLevel.BASIC)
    public ResponseEntity<?> deleteUser(@RestPath String username) {
        Authentication authentication =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        if (!userService.usernameExistsIgnoreCase(username)) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "User not found."));
        }
        // Get the currently authenticated username
        String currentUsername = authentication.getName();
        // Check if the provided username matches the current session's username
        if (currentUsername.equalsIgnoreCase(username)) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "Cannot delete your own account."));
        }
        userService.deleteUser(username);
        return ResponseEntity.ok(Map.of("message", "User deleted successfully"));
    }

    @RolesAllowed({"ROLE_ADMIN"})
    @POST
    @Path("/admin/transferOwnership")
    public ResponseEntity<?> transferOwnership(OwnershipTransfer request) {
        Authentication authentication =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        orgOwnerService.transfer(request.userId(), authentication);
        return ResponseEntity.ok(Map.of("message", "Organization ownership transferred."));
    }

    public record OwnershipTransfer(Long userId) {}

    @PreAuthorize("@principalPolicy.isHumanUser(authentication) && !hasAuthority('ROLE_DEMO_USER')")
    @POST
    @Path("/get-api-key")
    public ResponseEntity<Map<String, String>> getApiKey() {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body(Map.of("error", "User not authenticated."));
        }
        String username = principal.getName();
        String apiKey = userService.getApiKeyForUser(username);
        if (apiKey == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "API key not found for user."));
        }
        return ResponseEntity.ok(Map.of("apiKey", apiKey));
    }

    @PreAuthorize("@principalPolicy.isHumanUser(authentication) && !hasAuthority('ROLE_DEMO_USER')")
    @POST
    @Path("/update-api-key")
    public ResponseEntity<Map<String, String>> updateApiKey() {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body(Map.of("error", "User not authenticated."));
        }
        String username = principal.getName();
        User user = userService.refreshApiKeyForUser(username);
        String apiKey = user.getApiKey();
        if (apiKey == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "API key not found for user."));
        }
        return ResponseEntity.ok(Map.of("apiKey", apiKey));
    }

    /**
     * Helper method to build the login URL from the application configuration or request.
     *
     * @param request The HTTP request
     * @return The login URL
     */
    private String buildLoginUrl(HttpServletRequest request) {
        String baseUrl;
        String configuredFrontendUrl = applicationProperties.getSystem().getFrontendUrl();
        if (configuredFrontendUrl != null && !configuredFrontendUrl.trim().isEmpty()) {
            // Use configured frontend URL (remove trailing slash if present)
            baseUrl =
                    configuredFrontendUrl.endsWith("/")
                            ? configuredFrontendUrl.substring(0, configuredFrontendUrl.length() - 1)
                            : configuredFrontendUrl;
        } else {
            // Fall back to backend URL from request
            baseUrl =
                    request.getScheme()
                            + "://"
                            + request.getServerName()
                            + (request.getServerPort() != 80 && request.getServerPort() != 443
                                    ? ":" + request.getServerPort()
                                    : "");
        }
        return baseUrl + "/login";
    }

    /**
     * Helper method to process a single email invitation.
     *
     * @param email The email address to invite
     * @param teamId The team ID to assign the user to
     * @param role The role to assign to the user
     * @param loginUrl The URL to the login page
     * @return InviteResult containing success status and optional error message
     */
    private InviteResult processEmailInvite(
            String email, Long teamId, String role, String loginUrl) {
        try {
            if (!EmailAddresses.isValidAccountAddress(email)) {
                return InviteResult.failure(email + ": Invalid email format");
            }

            // Check if user already exists
            if (userService.usernameExistsIgnoreCase(email)) {
                return InviteResult.failure(email + ": User already exists");
            }

            // Generate random password
            String temporaryPassword = java.util.UUID.randomUUID().toString().substring(0, 12);

            // Create user with forceChange=true
            SaveUserRequest.Builder builder =
                    SaveUserRequest.builder()
                            .username(email)
                            .password(temporaryPassword)
                            .teamId(teamId)
                            .role(role)
                            .firstLogin(true);
            userService.saveUserCore(builder.build());

            // Send invite email
            try {
                emailService.get().sendInviteEmail(email, email, temporaryPassword, loginUrl);
                log.info("Sent invite email to: {}", email);
                return InviteResult.success();
            } catch (Exception emailEx) {
                log.error("Failed to send invite email to {}: {}", email, emailEx.getMessage());
                return InviteResult.failure(email + ": User created but email failed to send");
            }

        } catch (Exception e) {
            log.error("Failed to invite user {}: {}", email, e.getMessage());
            return InviteResult.failure(email + ": " + e.getMessage());
        }
    }

    /** Result object for individual email invite processing. */
    private static class InviteResult {
        private final boolean success;
        private final String errorMessage;

        private InviteResult(boolean success, String errorMessage) {
            this.success = success;
            this.errorMessage = errorMessage;
        }

        static InviteResult success() {
            return new InviteResult(true, null);
        }

        static InviteResult failure(String errorMessage) {
            return new InviteResult(false, errorMessage);
        }

        boolean isSuccess() {
            return success;
        }

        String getErrorMessage() {
            return errorMessage;
        }
    }

    @PreAuthorize("@principalPolicy.isHumanUser(authentication)")
    @POST
    @Path("/complete-initial-setup")
    public ResponseEntity<?> completeInitialSetup() {
        try {
            String username = userService.getCurrentUsername();
            if (username == null || "anonymousUser".equalsIgnoreCase(username)) {
                return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                        .body("User not authenticated");
            }

            Optional<User> userOpt = userService.findByUsernameIgnoreCase(username);
            if (userOpt.isEmpty()) {
                return ResponseEntity.status(HttpStatus.NOT_FOUND).body("User not found");
            }

            User user = userOpt.get();
            user.setHasCompletedInitialSetup(true);
            userRepository.save(user);

            log.info("User {} completed initial setup", username);
            return ResponseEntity.ok().body(Map.of("success", true));
        } catch (Exception e) {
            log.error("Error completing initial setup", e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body("Failed to complete initial setup");
        }
    }

    /** Lists enabled signing recipients; SaaS always restricts discovery to the caller's team. */
    @PreAuthorize("@principalPolicy.isHumanUser(authentication)")
    @GET
    @Path("/users")
    public ResponseEntity<List<UserSummaryDTO>> listUsers() {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }

        Optional<User> callerOpt = userService.findByUsernameIgnoreCase(principal.getName());
        if (callerOpt.isEmpty() || !callerOpt.get().isEnabled()) {
            return ResponseEntity.ok(List.of());
        }

        // Anonymous (SaaS) accounts must never enumerate users, in any scope or team.
        if (callerOpt.map(UserController::isAnonymousUser).orElse(false)) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }

        if (environment.matchesProfiles("saas")) {
            Team callerTeam = callerOpt.map(User::getTeam).orElse(null);
            if (callerTeam == null || isSystemTeam(callerTeam)) {
                return ResponseEntity.ok(List.of(toUserSummaryDTO(callerOpt.get())));
            }
            return ResponseEntity.ok(
                    userRepository.findEnabledSigningUsersByTeamId(callerTeam.getId()));
        }
        return ResponseEntity.ok(userRepository.findEnabledSigningUsers());
    }

    // SaaS anonymous accounts, which must not enumerate users.
    private static boolean isAnonymousUser(User user) {
        return AuthenticationType.ANONYMOUS.name().equalsIgnoreCase(user.getAuthenticationType());
    }

    // System teams (Default/Internal) are not enumerable through the signing picker.
    private static boolean isSystemTeam(Team team) {
        String name = team.getName();
        return TeamService.DEFAULT_TEAM_NAME.equalsIgnoreCase(name)
                || TeamService.INTERNAL_TEAM_NAME.equalsIgnoreCase(name);
    }

    private UserSummaryDTO toUserSummaryDTO(User user) {
        return new UserSummaryDTO(
                user.getId(),
                user.getUsername(),
                user.getUsername(), // Use username as displayName
                user.getTeam() != null ? user.getTeam().getName() : null,
                user.isEnabled());
    }
}
