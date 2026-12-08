package stirling.software.proprietary.security.controller.api;

import static org.hamcrest.Matchers.containsString;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static stirling.software.proprietary.testsupport.forka.mvc.MockMvcRequestBuilders.delete;
import static stirling.software.proprietary.testsupport.forka.mvc.MockMvcRequestBuilders.get;
import static stirling.software.proprietary.testsupport.forka.mvc.MockMvcRequestBuilders.post;
import static stirling.software.proprietary.testsupport.forka.mvc.MockMvcResultMatchers.jsonPath;
import static stirling.software.proprietary.testsupport.forka.mvc.MockMvcResultMatchers.status;

import java.security.Principal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.enumeration.Role;
import stirling.software.proprietary.security.model.InviteToken;
import stirling.software.proprietary.security.repository.InviteTokenRepository;
import stirling.software.proprietary.security.repository.TeamRepository;
import stirling.software.proprietary.security.service.EmailService;
import stirling.software.proprietary.security.service.InviteRedemptionService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.service.UserLicenseSettingsService;
import stirling.software.proprietary.testsupport.forka.mvc.MockMvc;
import stirling.software.proprietary.testsupport.forka.mvc.MockMvcBuilders;

@ExtendWith(MockitoExtension.class)
@DisplayName("InviteLinkController - additional coverage")
class InviteLinkControllerMoreTest {

    @Mock private InviteTokenRepository inviteTokenRepository;
    @Mock private TeamRepository teamRepository;
    @Mock private UserService userService;
    @Mock private EmailService emailService;
    @Mock private UserLicenseSettingsService userLicenseSettingsService;
    @Mock private InviteRedemptionService inviteRedemptionService;

    private ApplicationProperties applicationProperties;
    private MockMvc mockMvc;
    private Principal adminPrincipal;

    @BeforeEach
    void setUp() {
        applicationProperties = new ApplicationProperties();
        applicationProperties.getMail().setEnableInvites(true);
        applicationProperties.getMail().setInviteLinkExpiryHours(24);
        applicationProperties.getSystem().setFrontendUrl("https://frontend.example.com");

        adminPrincipal = () -> "admin";

        InviteLinkController controller =
                new InviteLinkController(
                        inviteTokenRepository,
                        teamRepository,
                        userService,
                        applicationProperties,
                        Optional.of(emailService),
                        userLicenseSettingsService,
                        inviteRedemptionService);
        mockMvc = MockMvcBuilders.standaloneSetup(controller).build();
    }

    private static InviteToken validInvite(String token) {
        InviteToken invite = new InviteToken();
        invite.setToken(token);
        invite.setExpiresAt(LocalDateTime.now().plusHours(2));
        invite.setRole(Role.USER.getRoleId());
        invite.setUsed(false);
        return invite;
    }

    @Nested
    @DisplayName("generate")
    class Generate {

        @Test
        @DisplayName("rejects sendEmail without an email address")
        void sendEmailWithoutAddress() throws Exception {
            mockMvc.perform(
                            post("/api/v1/invite/generate")
                                    .principal(adminPrincipal)
                                    .param("sendEmail", "true"))
                    .andExpect(status().isBadRequest())
                    .andExpect(
                            jsonPath("$.error")
                                    .value("Cannot send email without an email address"));
        }

        @Test
        @DisplayName("rejects an address that has no deliverable domain")
        void rejectsMalformedEmail() throws Exception {
            mockMvc.perform(
                            post("/api/v1/invite/generate")
                                    .principal(adminPrincipal)
                                    .param("email", "a@"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").value("Invalid email address"));

            verify(inviteTokenRepository, never()).save(any());
        }

        @Test
        @DisplayName("rejects an address that could not become an account")
        void rejectsEmailThatCannotBecomeAUsername() throws Exception {
            mockMvc.perform(
                            post("/api/v1/invite/generate")
                                    .principal(adminPrincipal)
                                    .param("email", "o'brien@example.com"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").value("Invalid email address"));

            verify(inviteTokenRepository, never()).save(any());
        }

        @Test
        @DisplayName("rejects a team that does not exist")
        void rejectsUnknownTeam() throws Exception {
            when(userService.usernameExistsIgnoreCase("new@ex.com")).thenReturn(false);
            when(inviteTokenRepository.findByEmail("new@ex.com")).thenReturn(Optional.empty());
            when(userLicenseSettingsService.calculateMaxAllowedUsers()).thenReturn(5);
            when(teamRepository.findById(999_999L)).thenReturn(Optional.empty());

            mockMvc.perform(
                            post("/api/v1/invite/generate")
                                    .principal(adminPrincipal)
                                    .param("email", "new@ex.com")
                                    .param("teamId", "999999"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").value("Team not found"));

            verify(inviteTokenRepository, never()).save(any());
        }

        @Test
        @DisplayName("returns conflict when the user already exists")
        void userAlreadyExists() throws Exception {
            when(userService.usernameExistsIgnoreCase("dup@ex.com")).thenReturn(true);

            mockMvc.perform(
                            post("/api/v1/invite/generate")
                                    .principal(adminPrincipal)
                                    .param("email", "dup@ex.com"))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.error").value("User already exists"));
        }

        @Test
        @DisplayName("returns conflict when an active invite already exists")
        void activeInviteExists() throws Exception {
            when(userService.usernameExistsIgnoreCase("dup@ex.com")).thenReturn(false);
            when(inviteTokenRepository.findByEmail("dup@ex.com"))
                    .thenReturn(Optional.of(validInvite("existing")));

            mockMvc.perform(
                            post("/api/v1/invite/generate")
                                    .principal(adminPrincipal)
                                    .param("email", "dup@ex.com"))
                    .andExpect(status().isConflict())
                    .andExpect(
                            jsonPath("$.error")
                                    .value(
                                            "An active invite already exists for this email"
                                                    + " address"));
        }

        @Test
        @DisplayName("rejects assigning the INTERNAL_API_USER role")
        void rejectsInternalApiRole() throws Exception {
            when(userLicenseSettingsService.calculateMaxAllowedUsers()).thenReturn(5);
            mockMvc.perform(
                            post("/api/v1/invite/generate")
                                    .principal(adminPrincipal)
                                    .param("role", Role.INTERNAL_API_USER.getRoleId()))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").value("Cannot assign INTERNAL_API_USER role"));
        }
    }

    @Nested
    @DisplayName("list")
    class ListInvites {

        @Test
        @DisplayName("returns the active invites with their metadata")
        void listsActiveInvites() throws Exception {
            InviteToken invite = validInvite("t1");
            invite.setId(11L);
            invite.setEmail("a@ex.com");
            invite.setCreatedBy("admin");
            invite.setCreatedAt(LocalDateTime.now());
            when(inviteTokenRepository.findByUsedFalseAndExpiresAtAfter(any(LocalDateTime.class)))
                    .thenReturn(List.of(invite));

            mockMvc.perform(get("/api/v1/invite/list"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.invites[0].id").value(11))
                    .andExpect(jsonPath("$.invites[0].email").value("a@ex.com"));
        }
    }

    @Nested
    @DisplayName("revoke")
    class Revoke {

        @Test
        @DisplayName("returns 404 when the invite does not exist")
        void notFound() throws Exception {
            when(inviteTokenRepository.findById(99L)).thenReturn(Optional.empty());

            mockMvc.perform(delete("/api/v1/invite/revoke/99"))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.error").value("Invite not found"));

            verify(inviteTokenRepository, never()).deleteById(any());
        }

        @Test
        @DisplayName("deletes the invite when present")
        void deletesInvite() throws Exception {
            when(inviteTokenRepository.findById(5L)).thenReturn(Optional.of(validInvite("t")));

            mockMvc.perform(delete("/api/v1/invite/revoke/5"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.message").value("Invite link revoked successfully"));

            verify(inviteTokenRepository).deleteById(5L);
        }
    }

    @Nested
    @DisplayName("cleanup")
    class Cleanup {

        @Test
        @DisplayName("deletes only the expired or used invites")
        void deletesExpiredInvites() throws Exception {
            InviteToken expired = new InviteToken();
            expired.setExpiresAt(LocalDateTime.now().minusHours(1));
            InviteToken active = validInvite("active");
            when(inviteTokenRepository.findAll()).thenReturn(List.of(expired, active));

            mockMvc.perform(post("/api/v1/invite/cleanup"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.deletedCount").value(1));

            verify(inviteTokenRepository).deleteAll(List.of(expired));
        }
    }

    @Nested
    @DisplayName("validate")
    class Validate {

        @Test
        @DisplayName("returns details for a valid token")
        void validToken() throws Exception {
            InviteToken invite = validInvite("good");
            invite.setEmail("a@ex.com");
            when(inviteTokenRepository.findByToken("good")).thenReturn(Optional.of(invite));
            when(userService.usernameExistsIgnoreCase("a@ex.com")).thenReturn(false);

            mockMvc.perform(get("/api/v1/invite/validate/good"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.email").value("a@ex.com"))
                    .andExpect(jsonPath("$.emailRequired").value(false));
        }

        @Test
        @DisplayName("returns 404 for an already-used token")
        void usedToken() throws Exception {
            InviteToken invite = validInvite("used");
            invite.setUsed(true);
            when(inviteTokenRepository.findByToken("used")).thenReturn(Optional.of(invite));

            mockMvc.perform(get("/api/v1/invite/validate/used"))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.error").value("Invalid invite link"));
        }

        @Test
        @DisplayName("returns 404 when the pre-set email already has an account")
        void emailAlreadyExists() throws Exception {
            InviteToken invite = validInvite("dup");
            invite.setEmail("taken@ex.com");
            when(inviteTokenRepository.findByToken("dup")).thenReturn(Optional.of(invite));
            when(userService.usernameExistsIgnoreCase("taken@ex.com")).thenReturn(true);

            mockMvc.perform(get("/api/v1/invite/validate/dup")).andExpect(status().isNotFound());
        }
    }

    @Nested
    @DisplayName("accept")
    class Accept {

        @Test
        @DisplayName("rejects a missing password")
        void missingPassword() throws Exception {
            mockMvc.perform(post("/api/v1/invite/accept/tok").param("password", ""))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").value("Password is required"));
        }

        @Test
        @DisplayName("returns 404 for an expired token")
        void expiredToken() throws Exception {
            InviteToken invite = validInvite("exp");
            invite.setExpiresAt(LocalDateTime.now().minusHours(1));
            when(inviteTokenRepository.findByToken("exp")).thenReturn(Optional.of(invite));

            mockMvc.perform(post("/api/v1/invite/accept/exp").param("password", "secret123"))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.error").value("Invalid invite link"));
        }

        @Test
        @DisplayName("requires an email when the invite has none")
        void emailRequired() throws Exception {
            InviteToken invite = validInvite("noemail");
            invite.setEmail(null);
            when(inviteTokenRepository.findByToken("noemail")).thenReturn(Optional.of(invite));

            mockMvc.perform(post("/api/v1/invite/accept/noemail").param("password", "secret123"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").value("Email address is required"));
        }

        @Test
        @DisplayName("rejects a malformed email on a general link")
        void rejectsMalformedEmailOnAccept() throws Exception {
            InviteToken invite = validInvite("general");
            invite.setEmail(null);
            when(inviteTokenRepository.findByToken("general")).thenReturn(Optional.of(invite));

            mockMvc.perform(
                            post("/api/v1/invite/accept/general")
                                    .param("email", "a@")
                                    .param("password", "secret123"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").value("Invalid email address"));

            verify(userService, never()).saveUserCore(any());
        }

        @Test
        @DisplayName("creates the account using the pre-set email")
        void createsWithPresetEmail() throws Exception {
            InviteToken invite = validInvite("preset");
            invite.setEmail("preset@ex.com");
            invite.setTeamId(3L);
            when(inviteTokenRepository.findByToken("preset")).thenReturn(Optional.of(invite));
            when(userService.usernameExistsIgnoreCase("preset@ex.com")).thenReturn(false);
            when(teamRepository.existsById(3L)).thenReturn(true);
            when(inviteRedemptionService.redeem(invite, "preset@ex.com", "secret123"))
                    .thenReturn(true);

            mockMvc.perform(post("/api/v1/invite/accept/preset").param("password", "secret123"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.username").value("preset@ex.com"));

            verify(inviteRedemptionService).redeem(invite, "preset@ex.com", "secret123");
        }

        @Test
        @DisplayName("returns 404 when a concurrent redemption consumed the token first")
        void losesTheRaceForTheToken() throws Exception {
            InviteToken invite = validInvite("general");
            invite.setEmail(null);
            when(inviteTokenRepository.findByToken("general")).thenReturn(Optional.of(invite));
            when(userService.usernameExistsIgnoreCase("second@ex.com")).thenReturn(false);
            when(inviteRedemptionService.redeem(invite, "second@ex.com", "secret123"))
                    .thenReturn(false);

            mockMvc.perform(
                            post("/api/v1/invite/accept/general")
                                    .param("email", "second@ex.com")
                                    .param("password", "secret123"))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.error").value("Invalid invite link"));
        }

        @Test
        @DisplayName("rejects a malformed pre-set email from an older invite")
        void rejectsMalformedPresetEmail() throws Exception {
            InviteToken invite = validInvite("legacy");
            invite.setEmail("a@");
            when(inviteTokenRepository.findByToken("legacy")).thenReturn(Optional.of(invite));

            mockMvc.perform(post("/api/v1/invite/accept/legacy").param("password", "secret123"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").value("Invalid email address"));

            verify(userService, never()).saveUserCore(any());
        }

        @Test
        @DisplayName("rejects an invite whose team was deleted after it was issued")
        void rejectsDeletedTeam() throws Exception {
            InviteToken invite = validInvite("orphan");
            invite.setEmail("orphan@ex.com");
            invite.setTeamId(42L);
            when(inviteTokenRepository.findByToken("orphan")).thenReturn(Optional.of(invite));
            when(userService.usernameExistsIgnoreCase("orphan@ex.com")).thenReturn(false);
            when(teamRepository.existsById(42L)).thenReturn(false);

            mockMvc.perform(post("/api/v1/invite/accept/orphan").param("password", "secret123"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").value("Team not found"));

            verify(userService, never()).saveUserCore(any());
            verify(inviteTokenRepository, never()).save(invite);
        }

        @Test
        @DisplayName("refuses redemption once the licence limit is reached")
        void refusesAtLicenceLimit() throws Exception {
            InviteToken invite = validInvite("atcap");
            invite.setEmail("late@ex.com");
            when(inviteTokenRepository.findByToken("atcap")).thenReturn(Optional.of(invite));
            when(userService.usernameExistsIgnoreCase("late@ex.com")).thenReturn(false);
            // The link was minted while slots were free; the workspace has filled up since.
            when(userLicenseSettingsService.wouldExceedLimit(1)).thenReturn(true);
            when(userLicenseSettingsService.calculateMaxAllowedUsers()).thenReturn(100);

            mockMvc.perform(post("/api/v1/invite/accept/atcap").param("password", "secret123"))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.error").value(containsString("limit of 100 users")));

            verify(inviteRedemptionService, never()).redeem(any(), any(), any());
        }
    }
}
