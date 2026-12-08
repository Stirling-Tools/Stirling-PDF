package stirling.software.proprietary.security.controller.api;

import java.security.Principal;
import java.time.LocalDateTime;
import java.util.*;

import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.RestPath;

import jakarta.annotation.security.RolesAllowed;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.constraints.NotNull;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.core.Context;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.OptionalBean;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.enumeration.Role;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.security.model.InviteToken;
import stirling.software.proprietary.security.repository.InviteTokenRepository;
import stirling.software.proprietary.security.repository.TeamRepository;
import stirling.software.proprietary.security.service.EmailService;
import stirling.software.proprietary.security.service.InviteRedemptionService;
import stirling.software.proprietary.security.service.TeamService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.security.util.EmailAddresses;
import stirling.software.proprietary.service.UserLicenseSettingsService;

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/invite")
@Tag(
        name = "Invite",
        description =
                """
                Invite-link generation and acceptance endpoints for onboarding new users.

                Provides the ability to issue invitation tokens, send optional email invites,
                validate and accept invite links, and manage pending invitations for teams.

                Typical use cases include:
                • Admin workflows for issuing time-limited invitations to external users
                • Self-service invite acceptance and team assignment
                • License limit enforcement when provisioning new accounts

                Target users: administrators and automation scripts orchestrating user onboarding.
                """)
@Slf4j
@RequiredArgsConstructor
public class InviteLinkController {

    private final InviteTokenRepository inviteTokenRepository;
    private final TeamRepository teamRepository;
    private final UserService userService;
    private final ApplicationProperties applicationProperties;
    @OptionalBean private final Optional<EmailService> emailService;
    private final UserLicenseSettingsService userLicenseSettingsService;
    private final InviteRedemptionService inviteRedemptionService;

    /**
     * Generate a new invite link (admin only)
     *
     * @param email The email address to invite
     * @param role The role to assign (default: ROLE_USER)
     * @param teamId The team to assign (optional, uses default team if not provided)
     * @param expiryHours Custom expiry hours (optional, uses default from config)
     * @param sendEmail Whether to send the invite link via email (default: false)
     * @param principal The authenticated admin user
     * @param request The HTTP request
     * @return ResponseEntity with the invite link or error
     */
    @RolesAllowed({"ROLE_ADMIN"})
    @POST
    @Path("/generate")
    public ResponseEntity<?> generateInviteLink(
            @RestForm String email,
            @RestForm @DefaultValue("ROLE_USER") String role,
            @RestForm Long teamId,
            @RestForm Integer expiryHours,
            @RestForm @DefaultValue("false") boolean sendEmail,
            @RestForm String frontendBaseUrl,
            @Context HttpServletRequest request) {
        Principal principal =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();

        try {
            // Check if email invites are enabled
            if (!applicationProperties.getMail().isEnableInvites()) {
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", "Email invites are not enabled"));
            }

            // If email is provided, validate and check for conflicts
            if (email != null && !email.trim().isEmpty()) {
                // The address becomes the account's username at redemption, so it has to be
                // usable now: a link minted for "a@" only fails when someone tries to redeem it.
                if (!EmailAddresses.isValidAccountAddress(email)) {
                    return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                            .body(Map.of("error", "Invalid email address"));
                }

                email = email.trim().toLowerCase();

                // Check if user already exists
                if (userService.usernameExistsIgnoreCase(email)) {
                    return ResponseEntity.status(HttpStatus.CONFLICT)
                            .body(Map.of("error", "User already exists"));
                }

                // Check if there's already an active invite for this email
                Optional<InviteToken> existingInvite = inviteTokenRepository.findByEmail(email);
                if (existingInvite.isPresent() && existingInvite.get().isValid()) {
                    return ResponseEntity.status(HttpStatus.CONFLICT)
                            .body(
                                    Map.of(
                                            "error",
                                            "An active invite already exists for this email"
                                                    + " address"));
                }

            } else {
                // No email provided - this is a general invite link
                email = null; // Ensure it's null, not empty string

                // Cannot send email if no email address provided
                if (sendEmail) {
                    return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                            .body(Map.of("error", "Cannot send email without an email address"));
                }
            }

            long currentUserCount = userService.getTotalUsersCount();
            long activeInvites = inviteTokenRepository.countActiveInvites(LocalDateTime.now());
            int maxUsers = userLicenseSettingsService.calculateMaxAllowedUsers();

            if (currentUserCount + activeInvites >= maxUsers) {
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(
                                Map.of(
                                        "error",
                                        "License limit reached ("
                                                + (currentUserCount + activeInvites)
                                                + "/"
                                                + maxUsers
                                                + " users). Contact your administrator to"
                                                + " upgrade your license."));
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
                if (selectedTeam == null) {
                    return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                            .body(Map.of("error", "Team not found"));
                }
                if (TeamService.INTERNAL_TEAM_NAME.equals(selectedTeam.getName())) {
                    return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                            .body(Map.of("error", "Cannot assign users to Internal team"));
                }
            }

            // Generate token
            String token = UUID.randomUUID().toString();

            // Determine expiry time
            int effectiveExpiryHours =
                    (expiryHours != null && expiryHours > 0)
                            ? expiryHours
                            : applicationProperties.getMail().getInviteLinkExpiryHours();
            LocalDateTime expiresAt = LocalDateTime.now().plusHours(effectiveExpiryHours);

            // Create invite token
            InviteToken inviteToken = new InviteToken();
            inviteToken.setToken(token);
            inviteToken.setEmail(email);
            inviteToken.setRole(role);
            inviteToken.setTeamId(effectiveTeamId);
            inviteToken.setExpiresAt(expiresAt);
            inviteToken.setCreatedBy(principal.getName());

            inviteTokenRepository.save(inviteToken);

            // Build invite URL: system.frontendUrl → caller's frontendBaseUrl → system.backendUrl →
            // request URL
            String baseUrl;
            String configuredFrontendUrl = applicationProperties.getSystem().getFrontendUrl();
            String configuredBackendUrl = applicationProperties.getSystem().getBackendUrl();
            if (configuredFrontendUrl != null && !configuredFrontendUrl.trim().isEmpty()) {
                baseUrl = configuredFrontendUrl.trim();
            } else if (frontendBaseUrl != null && !frontendBaseUrl.trim().isEmpty()) {
                baseUrl = frontendBaseUrl.trim();
            } else if (configuredBackendUrl != null && !configuredBackendUrl.trim().isEmpty()) {
                baseUrl = configuredBackendUrl.trim();
            } else {
                baseUrl =
                        request.getScheme()
                                + "://"
                                + request.getServerName()
                                + (request.getServerPort() != 80 && request.getServerPort() != 443
                                        ? ":" + request.getServerPort()
                                        : "");
            }
            if (baseUrl.endsWith("/")) {
                baseUrl = baseUrl.substring(0, baseUrl.length() - 1);
            }
            String inviteUrl = baseUrl + "/invite/" + token;

            log.info("Generated invite link for {} by {}", email, principal.getName());

            // Optionally send email
            boolean emailSent = false;
            String emailError = null;
            if (sendEmail) {
                if (!emailService.isPresent()) {
                    emailError = "Email service is not configured";
                    log.warn("Cannot send invite email: Email service not configured");
                } else {
                    try {
                        emailService
                                .get()
                                .sendInviteLinkEmail(email, inviteUrl, expiresAt.toString());
                        emailSent = true;
                        log.info("Sent invite link email to: {}", email);
                    } catch (Exception emailEx) {
                        emailError = emailEx.getMessage();
                        log.error(
                                "Failed to send invite email to {}: {}",
                                email,
                                emailEx.getMessage());
                    }
                }
            }

            Map<String, Object> response = new HashMap<>();
            response.put("token", token);
            response.put("inviteUrl", inviteUrl);
            response.put("email", email);
            response.put("expiresAt", expiresAt.toString());
            response.put("expiryHours", effectiveExpiryHours);
            if (sendEmail) {
                response.put("emailSent", emailSent);
                if (emailError != null) {
                    response.put("emailError", emailError);
                }
            }

            return ResponseEntity.ok(response);

        } catch (Exception e) {
            log.error("Failed to generate invite link: {}", e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Failed to generate invite link: " + e.getMessage()));
        }
    }

    /**
     * List all active invite links (admin only)
     *
     * @return List of active invite tokens
     */
    @RolesAllowed({"ROLE_ADMIN"})
    @GET
    @Path("/list")
    public ResponseEntity<?> listInviteLinks() {
        try {
            List<InviteToken> activeInvites =
                    inviteTokenRepository.findByUsedFalseAndExpiresAtAfter(LocalDateTime.now());

            List<Map<String, Object>> inviteList =
                    activeInvites.stream()
                            .map(
                                    invite -> {
                                        Map<String, Object> inviteMap = new HashMap<>();
                                        inviteMap.put("id", invite.getId());
                                        inviteMap.put("email", invite.getEmail());
                                        inviteMap.put("role", invite.getRole());
                                        inviteMap.put("teamId", invite.getTeamId());
                                        inviteMap.put("createdBy", invite.getCreatedBy());
                                        inviteMap.put(
                                                "createdAt", invite.getCreatedAt().toString());
                                        inviteMap.put(
                                                "expiresAt", invite.getExpiresAt().toString());
                                        return inviteMap;
                                    })
                            .toList();

            return ResponseEntity.ok(Map.of("invites", inviteList));

        } catch (Exception e) {
            log.error("Failed to list invite links: {}", e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Failed to list invite links"));
        }
    }

    /**
     * Revoke an invite link (admin only)
     *
     * @param inviteId The invite token ID to revoke
     * @return Success or error response
     */
    @RolesAllowed({"ROLE_ADMIN"})
    @DELETE
    @Path("/revoke/{inviteId}")
    public ResponseEntity<?> revokeInviteLink(@RestPath Long inviteId) {
        try {
            Optional<InviteToken> inviteOpt = inviteTokenRepository.findById(inviteId);
            if (inviteOpt.isEmpty()) {
                return ResponseEntity.status(HttpStatus.NOT_FOUND)
                        .body(Map.of("error", "Invite not found"));
            }

            inviteTokenRepository.deleteById(inviteId);
            log.info("Revoked invite link ID: {}", inviteId);

            return ResponseEntity.ok(Map.of("message", "Invite link revoked successfully"));

        } catch (Exception e) {
            log.error("Failed to revoke invite link: {}", e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Failed to revoke invite link"));
        }
    }

    /**
     * Clean up expired invite tokens (admin only)
     *
     * @return Number of deleted tokens
     */
    @RolesAllowed({"ROLE_ADMIN"})
    @POST
    @Path("/cleanup")
    public ResponseEntity<?> cleanupExpiredInvites() {
        try {
            List<InviteToken> expiredInvites =
                    inviteTokenRepository.findAll().stream()
                            .filter(invite -> !invite.isValid())
                            .toList();

            int count = expiredInvites.size();
            inviteTokenRepository.deleteAll(expiredInvites);

            log.info("Cleaned up {} expired invite tokens", count);

            return ResponseEntity.ok(Map.of("deletedCount", count));

        } catch (Exception e) {
            log.error("Failed to cleanup expired invites: {}", e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Failed to cleanup expired invites"));
        }
    }

    /**
     * Validate an invite token (public endpoint)
     *
     * @param token The invite token to validate
     * @return Invite details if valid, error otherwise
     */
    @GET
    @Path("/validate/{token}")
    public ResponseEntity<?> validateInviteToken(@RestPath String token) {
        try {
            Optional<InviteToken> inviteOpt = inviteTokenRepository.findByToken(token);

            if (inviteOpt.isEmpty()) {
                return invalidInviteResponse();
            }

            InviteToken invite = inviteOpt.get();

            if (invite.isUsed()) {
                return invalidInviteResponse();
            }

            if (invite.isExpired()) {
                return invalidInviteResponse();
            }

            // Check if user already exists (only if email is pre-set)
            if (invite.getEmail() != null
                    && userService.usernameExistsIgnoreCase(invite.getEmail())) {
                return invalidInviteResponse();
            }

            Map<String, Object> response = new HashMap<>();
            response.put("email", invite.getEmail());
            response.put("role", invite.getRole());
            response.put("expiresAt", invite.getExpiresAt().toString());
            response.put("emailRequired", invite.getEmail() == null);

            return ResponseEntity.ok(response);

        } catch (Exception e) {
            log.error("Failed to validate invite token: {}", e.getMessage(), e);
            return invalidInviteResponse();
        }
    }

    /**
     * Accept an invite and create user account (public endpoint)
     *
     * @param token The invite token
     * @param email The email address (required if not pre-set in invite)
     * @param password The password to set for the new account
     * @return Success or error response
     */
    @POST
    @Path("/accept/{token}")
    public ResponseEntity<?> acceptInvite(
            @RestPath String token, @RestForm String email, @NotNull @RestForm String password) {
        try {
            // Validate password
            if (password == null || password.isEmpty()) {
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", "Password is required"));
            }

            Optional<InviteToken> inviteOpt = inviteTokenRepository.findByToken(token);

            if (inviteOpt.isEmpty()) {
                return invalidInviteResponse();
            }

            InviteToken invite = inviteOpt.get();

            if (invite.isUsed()) {
                return invalidInviteResponse();
            }

            if (invite.isExpired()) {
                return invalidInviteResponse();
            }

            // Determine the email to use
            String effectiveEmail = invite.getEmail();
            if (effectiveEmail == null) {
                // Email not pre-set, must be provided by user
                if (email == null || email.trim().isEmpty()) {
                    return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                            .body(Map.of("error", "Email address is required"));
                }
                effectiveEmail = email;
            }

            // Preset addresses on older invites were never validated, so check both sources
            if (!EmailAddresses.isValidAccountAddress(effectiveEmail)) {
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", "Invalid email address"));
            }
            effectiveEmail = effectiveEmail.trim().toLowerCase(Locale.ROOT);

            // Check if user already exists
            if (userService.usernameExistsIgnoreCase(effectiveEmail)) {
                return invalidInviteResponse();
            }

            // The team may have been deleted since the invite was issued
            if (invite.getTeamId() != null && !teamRepository.existsById(invite.getTeamId())) {
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", "Team not found"));
            }

            // Re-check the licence limit at redemption. The check when the link was generated
            // counted the invites outstanding at that moment; users can have been added since, and
            // a link issued while slots were free must not be able to create the user over the cap.
            if (userLicenseSettingsService.wouldExceedLimit(1)) {
                int maxUsers = userLicenseSettingsService.calculateMaxAllowedUsers();
                log.warn(
                        "Invite redemption refused for {}: licence limit of {} users reached",
                        effectiveEmail,
                        maxUsers);
                return ResponseEntity.status(HttpStatus.CONFLICT)
                        .body(
                                Map.of(
                                        "error",
                                        "This workspace has reached its limit of "
                                                + maxUsers
                                                + " users. Ask an administrator to add capacity,"
                                                + " then use this link again."));
            }

            // Consume the token and create the account together, so two redemptions racing on
            // one single-use link cannot both produce an account.
            if (!inviteRedemptionService.redeem(invite, effectiveEmail, password)) {
                return invalidInviteResponse();
            }

            log.info(
                    "User account created via invite link: {} with role: {}",
                    effectiveEmail,
                    invite.getRole());

            return ResponseEntity.ok(
                    Map.of("message", "Account created successfully", "username", effectiveEmail));

        } catch (Exception e) {
            log.error("Failed to accept invite: {}", e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Failed to create account"));
        }
    }

    private ResponseEntity<Map<String, String>> invalidInviteResponse() {
        return ResponseEntity.status(HttpStatus.NOT_FOUND)
                .body(Map.of("error", "Invalid invite link"));
    }
}
