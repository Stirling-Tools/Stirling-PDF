package stirling.software.proprietary.security.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.*;

import java.sql.SQLException;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.MessageSource;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionSynchronizationUtils;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.enumeration.Role;
import stirling.software.common.model.exception.UnsupportedProviderException;
import stirling.software.proprietary.access.repository.ResourceGrantRepository;
import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.repository.ToolChainStatRepository;
import stirling.software.proprietary.repository.ToolUsageStatRepository;
import stirling.software.proprietary.security.database.repository.AuthorityRepository;
import stirling.software.proprietary.security.database.repository.PersistentLoginRepository;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.AuthenticationType;
import stirling.software.proprietary.security.model.Authority;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.model.exception.UserLimitExceededException;
import stirling.software.proprietary.security.repository.TeamRepository;
import stirling.software.proprietary.security.session.SessionPersistentRegistry;
import stirling.software.proprietary.security.util.EmailAddresses;
import stirling.software.proprietary.storage.model.FileShare;
import stirling.software.proprietary.storage.model.StoredFile;
import stirling.software.proprietary.storage.repository.FileShareAccessRepository;
import stirling.software.proprietary.storage.repository.FileShareRepository;
import stirling.software.proprietary.storage.repository.StorageCleanupEntryRepository;
import stirling.software.proprietary.storage.repository.StoredFileRepository;
import stirling.software.proprietary.workflow.model.WorkflowSession;
import stirling.software.proprietary.workflow.repository.WorkflowParticipantRepository;
import stirling.software.proprietary.workflow.repository.WorkflowSessionRepository;
import stirling.software.proprietary.workflow.service.UserServerCertificateService;

@ExtendWith(MockitoExtension.class)
class UserServiceTest {

    @Mock private UserRepository userRepository;
    @Mock private TeamRepository teamRepository;
    @Mock private AuthorityRepository authorityRepository;
    @Mock private PasswordEncoder passwordEncoder;
    @Mock private MessageSource messageSource;
    @Mock private SessionPersistentRegistry sessionRegistry;
    @Mock private DatabaseServiceInterface databaseService;
    @Mock private ApplicationProperties.Security.OAUTH2 oAuth2;
    @Mock private PersistentLoginRepository persistentLoginRepository;
    @Mock private UserServerCertificateService userServerCertificateService;
    @Mock private WorkflowParticipantRepository workflowParticipantRepository;
    @Mock private WorkflowSessionRepository workflowSessionRepository;
    @Mock private StoredFileRepository storedFileRepository;
    @Mock private StorageCleanupEntryRepository storageCleanupEntryRepository;
    @Mock private FileShareRepository fileShareRepository;
    @Mock private FileShareAccessRepository fileShareAccessRepository;
    @Mock private ResourceGrantRepository resourceGrantRepository;

    @Mock
    private stirling.software.proprietary.integration.repository.IntegrationConfigRepository
            integrationConfigRepository;

    @Mock
    private stirling.software.proprietary.connectedaccount.ConnectedAccountService
            connectedAccountService;

    @Mock private TeamMembershipService teamMembershipService;
    @Mock private ApiKeyAuthenticationService apiKeyAuthenticationService;
    @Mock private ToolUsageStatRepository toolUsageStatRepository;
    @Mock private ToolChainStatRepository toolChainStatRepository;

    @Mock
    private org.springframework.beans.factory.ObjectProvider<
                    stirling.software.proprietary.service.UserLicenseSettingsService>
            licenseSettingsService;

    @org.mockito.Mock private stirling.software.proprietary.service.OrgOwnerService orgOwnerService;

    @Spy @InjectMocks private UserService userService;

    @Test
    void ownershipRefusalsPreventAllFourUserMutations() throws Exception {
        User owner = new User();
        owner.setId(1L);
        owner.setUsername("owner");
        owner.addAuthority(new Authority(Role.ADMIN.getRoleId(), owner));
        doThrow(
                        new org.springframework.web.server.ResponseStatusException(
                                org.springframework.http.HttpStatus.BAD_REQUEST))
                .when(orgOwnerService)
                .protect(eq(1L), anyBoolean());
        assertThrows(
                org.springframework.web.server.ResponseStatusException.class,
                () -> userService.changeRole(owner, Role.USER.getRoleId()));
        assertThrows(
                org.springframework.web.server.ResponseStatusException.class,
                () -> userService.changeUserEnabled(owner, false));
        assertThrows(
                org.springframework.web.server.ResponseStatusException.class,
                () -> userService.changePassword(owner, "replacement"));
        when(userRepository.findByUsernameIgnoreCase("owner")).thenReturn(Optional.of(owner));
        assertThrows(
                org.springframework.web.server.ResponseStatusException.class,
                () -> userService.deleteUser("owner"));
        verify(userRepository, never()).save(any());
        verify(userRepository, never()).delete(any());
        verifyNoInteractions(passwordEncoder, sessionRegistry);
    }

    @Test
    void saveUserCore_populatesFieldsAndPersists()
            throws SQLException, UnsupportedProviderException {
        Long teamId = 42L;
        Team team = new Team();
        team.setId(teamId);
        when(teamRepository.findById(teamId)).thenReturn(Optional.of(team));
        when(passwordEncoder.encode("plain")).thenReturn("encoded");
        when(userRepository.save(any(User.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        SaveUserRequest request =
                SaveUserRequest.builder()
                        .username("validUser")
                        .password("plain")
                        .ssoProviderId("sso-id")
                        .ssoProvider("provider-x")
                        .authenticationType(AuthenticationType.OAUTH2)
                        .teamId(teamId)
                        .role(Role.ADMIN.getRoleId())
                        .firstLogin(true)
                        .enabled(false)
                        .requireMfa(true)
                        .mfaEnabled(true)
                        .mfaSecret("top-secret")
                        .mfaLastUsedStep(5L)
                        .build();

        User saved = userService.saveUserCore(request);

        ArgumentCaptor<User> userCaptor = ArgumentCaptor.forClass(User.class);
        verify(userRepository).save(userCaptor.capture());
        verify(databaseService).exportDatabase();

        User persisted = userCaptor.getValue();
        assertEquals("validUser", persisted.getUsername());
        assertEquals("encoded", persisted.getPassword());
        assertEquals("provider-x", persisted.getSsoProvider());
        assertEquals("sso-id", persisted.getSsoProviderId());
        assertEquals(team, persisted.getTeam());
        assertEquals("oauth2", persisted.getAuthenticationType());
        assertFalse(persisted.isEnabled());
        assertTrue(persisted.isFirstLogin());
        assertTrue(
                persisted.getAuthorities().stream()
                        .anyMatch(a -> Role.ADMIN.getRoleId().equals(a.getAuthority())));
        assertEquals(
                "true",
                persisted.getSettings().get(MfaService.MFA_REQUIRED_KEY),
                "MFA requirement should be stored");
        assertEquals(
                "true",
                persisted.getSettings().get(MfaService.MFA_ENABLED_KEY),
                "MFA enabled flag should be stored");
        assertEquals(
                "top-secret",
                persisted.getSettings().get(MfaService.MFA_SECRET_KEY),
                "MFA secret should be stored");
        assertEquals(
                "5",
                persisted.getSettings().get(MfaService.MFA_LAST_USED_STEP_KEY),
                "MFA last used step should be stored");
        assertSame(saved, persisted, "Returned user should be the persisted instance");
    }

    @Test
    void saveUserCoreStoresDecomposedUsernameInNfcForm()
            throws SQLException, UnsupportedProviderException {
        when(userRepository.save(any(User.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        User fromNfd =
                userService.saveUserCore(
                        SaveUserRequest.builder().username("a\u0308li").password("plain").build());
        User fromNfc =
                userService.saveUserCore(
                        SaveUserRequest.builder().username("\u00E4li").password("plain").build());

        assertEquals("\u00E4li", fromNfd.getUsername());
        // Same stored name for both spellings, so the unique index refuses the second account.
        assertEquals(fromNfc.getUsername(), fromNfd.getUsername());
    }

    @Test
    void saveUserCore_withoutTeam_usesDefaultTeam()
            throws SQLException, UnsupportedProviderException {
        Team defaultTeam = new Team();
        defaultTeam.setName("Default");
        when(teamRepository.findFirstByNameOrderByIdAsc("Default"))
                .thenReturn(Optional.of(defaultTeam));
        when(userRepository.save(any(User.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        SaveUserRequest request = SaveUserRequest.builder().username("anotherUser").build();

        User saved = userService.saveUserCore(request);

        verify(teamRepository).findFirstByNameOrderByIdAsc("Default");
        verify(teamRepository, never()).findById(anyLong());
        verify(databaseService).exportDatabase();
        assertEquals(defaultTeam, saved.getTeam(), "Default team should be applied");
    }

    @Test
    void saveUserCore_atLimit_refusesAndDoesNotPersist() {
        stirling.software.proprietary.service.UserLicenseSettingsService settings =
                mock(stirling.software.proprietary.service.UserLicenseSettingsService.class);
        when(licenseSettingsService.getIfAvailable()).thenReturn(settings);
        when(settings.calculateMaxAllowedUsers()).thenReturn(100);
        when(userRepository.count()).thenReturn(100L);
        when(userRepository.findByUsernameIgnoreCase(Role.INTERNAL_API_USER.getRoleId()))
                .thenReturn(Optional.empty());

        SaveUserRequest request = SaveUserRequest.builder().username("oneTooMany").build();

        UserLimitExceededException thrown =
                assertThrows(
                        UserLimitExceededException.class, () -> userService.saveUserCore(request));

        assertEquals(100, thrown.getMaxAllowedUsers());
        verify(userRepository, never()).save(any(User.class));
        verifyNoInteractions(databaseService);
    }

    @Test
    void saveUserCore_bypassUserLimit_createsInternalAccountAtLimit()
            throws SQLException, UnsupportedProviderException {
        Team internalTeam = new Team();
        internalTeam.setName("Internal");
        when(userRepository.save(any(User.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        // The internal API user is excluded from the count, so an installation sitting at its cap
        // must still be able to create it. No licence lookup should happen at all.
        SaveUserRequest request =
                SaveUserRequest.builder()
                        .username(Role.INTERNAL_API_USER.getRoleId())
                        .team(internalTeam)
                        .bypassUserLimit(true)
                        .build();

        User saved = userService.saveUserCore(request);

        assertEquals(Role.INTERNAL_API_USER.getRoleId(), saved.getUsername());
        verify(userRepository).save(any(User.class));
        verifyNoInteractions(licenseSettingsService);
    }

    @Test
    void processSSOPostLogin_autoCreatesUserWhenMissing()
            throws IllegalArgumentException, SQLException, UnsupportedProviderException {
        String username = "autoUser";
        doReturn(true).when(userService).isUsernameValid(username);
        when(userRepository.findBySsoProviderAndSsoProviderId("prov", "id"))
                .thenReturn(Optional.empty());
        when(userRepository.findByUsernameIgnoreCase(username)).thenReturn(Optional.empty());
        User created = new User();
        doReturn(created).when(userService).saveUserCore(any(SaveUserRequest.class));

        userService.processSSOPostLogin(username, "id", "prov", true, AuthenticationType.SAML2);

        ArgumentCaptor<SaveUserRequest> reqCaptor = ArgumentCaptor.forClass(SaveUserRequest.class);
        verify(userService).saveUserCore(reqCaptor.capture());
        SaveUserRequest captured = reqCaptor.getValue();

        assertEquals(username, captured.getUsername());
        assertEquals("id", captured.getSsoProviderId());
        assertEquals("prov", captured.getSsoProvider());
        assertEquals(AuthenticationType.SAML2, captured.getAuthenticationType());
    }

    @ParameterizedTest
    @ValueSource(strings = {"\u017Fam", "adm\u0131n", "\u212Aim"})
    void processSSOPostLogin_lookalikeClaimNeverBindsToAnotherAccount(String claim)
            throws IllegalArgumentException, SQLException, UnsupportedProviderException {
        // These fold onto sam/admin/kim under upper(), so they must stop before any lookup
        userService.processSSOPostLogin(
                claim, "attacker-sub", "prov", true, AuthenticationType.OAUTH2);

        verify(userRepository, never()).findByUsernameIgnoreCase(any());
        verify(userRepository, never()).save(any(User.class));
        verify(userService, never()).saveUserCore(any(SaveUserRequest.class));
    }

    @Test
    void addApiKeyToUserGeneratesAndPersists() {
        User user = new User();
        user.setUsername("user");
        when(userRepository.findByUsernameIgnoreCase("user")).thenReturn(Optional.of(user));
        when(userRepository.findByApiKey(any())).thenReturn(Optional.empty());
        when(userRepository.save(any(User.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        User updated = userService.addApiKeyToUser("user");

        assertNotNull(updated.getApiKey());
        verify(userRepository).save(user);
    }

    @Test
    void addApiKeyToUserRevokesOldMigratedShadowRow() {
        User user = new User();
        user.setUsername("user");
        user.setApiKey("old-secret");
        when(userRepository.findByUsernameIgnoreCase("user")).thenReturn(Optional.of(user));
        when(userRepository.findByApiKey(any())).thenReturn(Optional.empty());
        when(userRepository.save(any(User.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        User updated = userService.addApiKeyToUser("user");

        // Rotating a legacy key must revoke its migrated api_keys shadow row with the OLD secret,
        // and do so before the new key is generated - otherwise the old secret keeps
        // authenticating.
        org.mockito.InOrder inOrder = inOrder(apiKeyAuthenticationService, userRepository);
        inOrder.verify(apiKeyAuthenticationService).revokeMigratedKey("old-secret");
        inOrder.verify(userRepository).save(user);
        assertNotEquals("old-secret", updated.getApiKey());
    }

    @Test
    void getApiKeyForUserCreatesWhenMissing() {
        User user = new User();
        user.setUsername("user");
        when(userRepository.findByUsernameIgnoreCase("user")).thenReturn(Optional.of(user));
        when(userRepository.findByApiKey(any())).thenReturn(Optional.empty());
        when(userRepository.save(any(User.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        String apiKey = userService.getApiKeyForUser("user");

        assertNotNull(apiKey);
        verify(userRepository).save(user);
    }

    @Test
    void isUsernameValidRejectsReservedAndAcceptsEmail() {
        assertFalse(userService.isUsernameValid("ALL_USERS"));
        assertTrue(userService.isUsernameValid("valid@example.com"));
    }

    @Test
    void saveUserCoreAcceptsEveryAddressTheInviteGateLetsThrough() {
        for (String address :
                List.of(
                        "a@b.co",
                        "first.last+tag@sub.example.co.uk",
                        "o'brien@example.com",
                        "a!b@ex.com",
                        "a@ex..com",
                        "-a@ex.com",
                        "admin@localhost",
                        "a@b")) {
            if (EmailAddresses.isValidAccountAddress(address)) {
                assertTrue(
                        userService.isUsernameValid(address.trim()),
                        address + " passes the invite gate but saveUserCore would reject it");
            }
        }
    }

    @Test
    void deleteUser_withRelatedData_cleansUpInCorrectOrder() {
        User user = new User();
        user.setId(1L);
        user.setUsername("target");

        FileShare share = new FileShare();
        StoredFile ownedFile = new StoredFile();
        ownedFile.setOwner(user);
        ownedFile.setStorageKey("key-main");
        ownedFile.setHistoryStorageKey("key-history");
        Set<FileShare> shares = new HashSet<>();
        shares.add(share);
        ownedFile.setShares(shares);

        WorkflowSession session = new WorkflowSession();
        session.setOwner(user);

        FileShare inboundShare = new FileShare();
        when(userRepository.findByUsernameIgnoreCase("target")).thenReturn(Optional.of(user));
        when(workflowSessionRepository.findByOwnerOrderByCreatedAtDesc(user))
                .thenReturn(List.of(session));
        when(storedFileRepository.findAllByOwner(user)).thenReturn(List.of(ownedFile));
        when(fileShareRepository.findBySharedWithUser(user)).thenReturn(List.of(inboundShare));

        userService.deleteUser("target");

        verify(userServerCertificateService).deleteUserCertificate(1L);
        verify(fileShareAccessRepository).deleteByUser(user);
        // Inbound share (file shared with this user by others) cleaned up
        verify(fileShareAccessRepository).deleteByFileShare(inboundShare);
        verify(fileShareRepository).deleteAll(List.of(inboundShare));
        // Participant records in others' sessions de-linked (not deleted) to preserve audit trail
        verify(workflowParticipantRepository).clearUserReferences(user);
        verify(storedFileRepository).clearWorkflowSessionReferencesByOwner(user);
        verify(workflowSessionRepository).deleteAll(List.of(session));
        verify(fileShareAccessRepository).deleteByFileShare(share);
        verify(storedFileRepository).deleteAll(List.of(ownedFile));
        verify(userRepository).delete(user);
        // Persistent login (remember-me) tokens revoked
        verify(persistentLoginRepository).deleteByUsername("target");
        // Storage blobs scheduled for physical deletion
        verify(storageCleanupEntryRepository, times(2)).save(any());
        verify(userService).invalidateUserSessions("target");
    }

    @Test
    void deleteUser_erasesToolUsage() {
        User user = new User();
        user.setId(4L);
        user.setUsername("tracked");

        when(userRepository.findByUsernameIgnoreCase("tracked")).thenReturn(Optional.of(user));
        when(workflowSessionRepository.findByOwnerOrderByCreatedAtDesc(user)).thenReturn(List.of());
        when(storedFileRepository.findAllByOwner(user)).thenReturn(List.of());
        when(fileShareRepository.findBySharedWithUser(user)).thenReturn(List.of());

        userService.deleteUser("tracked");

        // Every table keys on the username, so a recreated name would inherit the old profile
        verify(toolUsageStatRepository).deleteByPrincipal("tracked");
        verify(toolChainStatRepository).deleteByPrincipal("tracked");
        // The erasures must not displace the user row itself
        verify(userRepository).delete(user);
    }

    @Test
    void changeUsername_erasesToolUsageHeldUnderTheOldName()
            throws SQLException, UnsupportedProviderException {
        User user = new User();
        user.setId(5L);
        user.setUsername("oldname");

        userService.changeUsername(user, "newname");

        assertEquals("newname", user.getUsername());
        verify(userRepository).save(user);
        verify(toolUsageStatRepository).deleteByPrincipal("oldname");
        verify(toolChainStatRepository).deleteByPrincipal("oldname");
        verify(toolUsageStatRepository, never()).deleteByPrincipal("newname");
        verify(toolChainStatRepository, never()).deleteByPrincipal("newname");
    }

    @Test
    void changeUsername_toTheSameName_keepsToolUsage()
            throws SQLException, UnsupportedProviderException {
        User user = new User();
        user.setId(6L);
        user.setUsername("samename");

        userService.changeUsername(user, "samename");

        verify(toolUsageStatRepository, never()).deleteByPrincipal(any());
        verify(toolChainStatRepository, never()).deleteByPrincipal(any());
    }

    @Test
    void deleteUser_withNoRelatedData_deletesUserSuccessfully() {
        User user = new User();
        user.setId(2L);
        user.setUsername("clean");

        when(userRepository.findByUsernameIgnoreCase("clean")).thenReturn(Optional.of(user));
        when(workflowSessionRepository.findByOwnerOrderByCreatedAtDesc(user)).thenReturn(List.of());
        when(storedFileRepository.findAllByOwner(user)).thenReturn(List.of());
        when(fileShareRepository.findBySharedWithUser(user)).thenReturn(List.of());

        userService.deleteUser("clean");

        verify(userRepository).delete(user);
        verify(fileShareAccessRepository, never()).deleteByFileShare(any());
        verify(workflowSessionRepository).deleteAll(List.of());
        verify(storedFileRepository).deleteAll(List.of());
    }

    @Test
    void deleteUser_internalApiUser_isNotDeleted() {
        Authority internalAuth = new Authority();
        internalAuth.setAuthority(Role.INTERNAL_API_USER.getRoleId());
        User user = new User();
        user.setId(3L);
        user.setUsername("internal");
        user.getAuthorities().add(internalAuth);

        when(userRepository.findByUsernameIgnoreCase("internal")).thenReturn(Optional.of(user));

        userService.deleteUser("internal");

        verify(userRepository, never()).delete(any());
        verify(workflowSessionRepository, never()).findByOwnerOrderByCreatedAtDesc(any());
    }

    @ParameterizedTest
    @CsvSource({
        "username, true", "password, true", "role, true", "enabled, true",
        "username, false", "password, false", "role, false", "enabled, false"
    })
    void userMutationExportsOnlyAfterSuccessfulCommit(String mutation, boolean commit)
            throws Exception {
        User user = new User();
        user.setId(5L);
        user.setUsername("before");
        TransactionSynchronizationManager.initSynchronization();
        try {
            switch (mutation) {
                case "username" -> userService.changeUsername(user, "after");
                case "password" -> userService.changePassword(user, "replacement");
                case "role" -> {
                    when(authorityRepository.findByUserId(5L))
                            .thenReturn(new Authority(Role.USER.getRoleId(), user));
                    userService.changeRole(user, Role.ADMIN.getRoleId());
                }
                case "enabled" -> userService.changeUserEnabled(user, false);
                default -> throw new IllegalArgumentException(mutation);
            }
            verify(databaseService, never()).exportDatabase();
            if (commit) {
                TransactionSynchronizationUtils.triggerAfterCommit();
                verify(databaseService).exportDatabase();
            } else {
                TransactionSynchronizationUtils.triggerAfterCompletion(
                        TransactionSynchronization.STATUS_ROLLED_BACK);
                verify(databaseService, never()).exportDatabase();
            }
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void saveUserCore_holdsTheDatabaseExportUntilAfterCommit()
            throws SQLException, UnsupportedProviderException {
        Team team = new Team();
        team.setId(7L);
        when(userRepository.save(any(User.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        SaveUserRequest request =
                SaveUserRequest.builder()
                        .username("deferredExport")
                        .team(team)
                        .role(Role.USER.getRoleId())
                        .authenticationType(AuthenticationType.WEB)
                        .build();

        TransactionSynchronizationManager.initSynchronization();
        try {
            userService.saveUserCore(request);

            // The insert has happened but nothing has committed. Exporting here would write a
            // backup missing this user (the export uses its own connection) and would hold the
            // admission lock across an EE notification mail that has no timeout.
            verify(userRepository).save(any(User.class));
            verify(databaseService, never()).exportDatabase();

            TransactionSynchronizationUtils.triggerAfterCommit();
            verify(databaseService).exportDatabase();
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void findByUsernameIgnoreCaseFoldsADecomposedSpelling() {
        User stored = new User();
        stored.setId(1L);
        stored.setUsername("Jos\u00e9");
        when(userRepository.findByUsernameIgnoreCase("Jos\u00e9")).thenReturn(Optional.of(stored));

        // A clipboard or a macOS file name can hand over the decomposed form of the same name.
        assertEquals(stored, userService.findByUsernameIgnoreCase("Jose\u0301").orElse(null));
        verify(userRepository).findByUsernameIgnoreCase("Jos\u00e9");
    }

    @Test
    void isUsernameTakenByOtherUserChecksTheStoredForm() {
        when(userRepository.existsByUsernameIgnoreCaseAndIdNot("Jos\u00e9", 2L)).thenReturn(true);

        assertTrue(userService.isUsernameTakenByOtherUser("Jose\u0301", 2L));
        verify(userRepository).existsByUsernameIgnoreCaseAndIdNot("Jos\u00e9", 2L);
    }
}
