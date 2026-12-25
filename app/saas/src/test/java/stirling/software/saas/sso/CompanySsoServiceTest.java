package stirling.software.saas.sso;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import stirling.software.common.model.enumeration.Role;
import stirling.software.common.model.enumeration.TeamRole;
import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.model.TeamMembership;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.Authority;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.repository.TeamMembershipRepository;
import stirling.software.proprietary.security.repository.TeamRepository;
import stirling.software.saas.config.SupabaseConfigurationProperties;
import stirling.software.saas.procurement.model.ProcurementDeal;
import stirling.software.saas.procurement.model.ProcurementQuote;
import stirling.software.saas.procurement.repository.ProcurementDealRepository;
import stirling.software.saas.procurement.repository.ProcurementQuoteRepository;
import stirling.software.saas.procurement.service.EnterpriseEntitlementService;
import stirling.software.saas.repository.SaasTeamExtensionsRepository;
import stirling.software.saas.repository.SupabaseUserRepository;
import stirling.software.saas.security.SignInCache;
import stirling.software.saas.service.SaasTeamExtensionService;

class CompanySsoServiceTest {
    CompanySsoStore store = mock(CompanySsoStore.class);
    UserRepository users = mock(UserRepository.class);
    SupabaseUserRepository supabaseUsers = mock(SupabaseUserRepository.class);
    TeamRepository teams = mock(TeamRepository.class);
    TeamMembershipRepository memberships = mock(TeamMembershipRepository.class);
    SaasTeamExtensionsRepository seats = mock(SaasTeamExtensionsRepository.class);
    ProcurementDealRepository deals = mock(ProcurementDealRepository.class);
    ProcurementQuoteRepository quotes = mock(ProcurementQuoteRepository.class);
    SupabaseSamlAdmin admin = mock(SupabaseSamlAdmin.class);
    CompanySsoProperties properties = new CompanySsoProperties();
    SupabaseConfigurationProperties supabase = new SupabaseConfigurationProperties();
    CompanySsoPolicy policy = mock(CompanySsoPolicy.class);
    SaasTeamExtensionService teamExtensions = mock(SaasTeamExtensionService.class);
    CompanySsoService service =
            new CompanySsoService(
                    properties,
                    supabase,
                    store,
                    policy,
                    admin,
                    users,
                    supabaseUsers,
                    teams,
                    memberships,
                    seats,
                    teamExtensions,
                    new EnterpriseEntitlementService(deals, quotes));
    UUID connectionId = UUID.randomUUID();
    UUID provider = UUID.randomUUID();
    UUID auth = UUID.randomUUID();
    UUID session = UUID.randomUUID();
    UUID originalAuth = UUID.randomUUID();
    Instant now = Instant.now();
    String token = "a".repeat(43);
    Team team = new Team();
    User user = new User();
    TeamMembership membership = new TeamMembership();
    ProcurementDeal deal = new ProcurementDeal(7L);

    @BeforeEach
    void setup() {
        supabase.setIssuer("https://project.supabase.co/auth/v1");
        properties.setEnabled(true);
        team.setId(7L);
        user.setId(4L);
        user.setSupabaseId(originalAuth);
        user.setTeam(team);
        user.setEmail("existing@example.com");
        membership.setMembershipId(10L);
        membership.setRole(TeamRole.LEADER);
        membership.setUser(user);
        membership.setTeam(team);
        deal.setDealId(3L);
        deal.setTrialStartedAt(LocalDateTime.ofInstant(now.minusSeconds(3600), ZoneOffset.UTC));
        deal.setTrialEndsAt(LocalDateTime.ofInstant(now.plusSeconds(3600), ZoneOffset.UTC));
        when(deals.findByTeamId(7L)).thenReturn(Optional.of(deal));
        when(store.lockWorkspace(4L, 7L)).thenReturn(true);
        when(store.hasNonEmailSubject(auth, provider)).thenReturn(true);
        when(teams.lockById(7L)).thenReturn(Optional.of(team));
        when(users.findById(4L)).thenReturn(Optional.of(user));
        when(supabaseUsers.findLinkedUser(originalAuth)).thenReturn(Optional.of(user));
        when(memberships.findByTeamIdAndUserId(7L, 4L)).thenReturn(Optional.of(membership));
        connection(true, 1);
        attempt(null, 1, now.plusSeconds(600));
    }

    @Test
    void metadataLimitCountsUtf8BytesBeforeContactingSupabase() {
        var localAdmin = new SupabaseSamlAdmin(properties, supabase);
        String atLimit = "é".repeat(65536);
        assertThatThrownBy(() -> localAdmin.save(null, "draft", atLimit))
                .hasMessageContaining("not been configured");
        assertThatThrownBy(() -> localAdmin.save(null, "draft", atLimit + "a"))
                .hasMessageContaining("128 KB");
    }

    @Test
    void discoveryUsesOnlyTheExactStaffAssignedDomain() {
        when(store.discover("example.com")).thenReturn(Optional.of(connectionId));
        assertThat(service.discover(" User+test@EXAMPLE.Com ")).isEqualTo(connectionId);
        assertThatThrownBy(() -> service.discover("user@sub.example.com"))
                .isInstanceOf(CompanySsoException.class)
                .hasMessageContaining("sign-in link");

        properties.setEnabled(false);
        assertThatThrownBy(() -> service.discover("user@example.com"))
                .isInstanceOf(CompanySsoException.class)
                .hasMessageContaining("sign-in link");
        verify(store).discover("example.com");
    }

    @ParameterizedTest
    @ValueSource(
            strings = {"example.com", "@example.com", "me@", "me@@example.com", "me@ example.com"})
    void malformedEmailNeverReachesDiscovery(String address) {
        assertThatThrownBy(() -> service.discover(address)).isInstanceOf(CompanySsoException.class);
        verify(store, never()).discover(any());
    }

    @Test
    void settingsShowAssignedDomainsAndConnectedCountOnlyAfterActivation() {
        when(store.discoveryDomains(provider)).thenReturn(List.of("example.com", "other.org"));
        when(store.countConnectedUsers(7L)).thenReturn(2L);
        var active = service.settings(original());
        assertThat(active.discoveryDomains()).containsExactly("example.com", "other.org");
        assertThat(active.connectedUserCount()).isEqualTo(2);
        connection(false, 1);
        var draft = service.settings(original());
        assertThat(draft.discoveryDomains()).isEmpty();
        assertThat(draft.connectedUserCount()).isZero();
        verify(store).discoveryDomains(provider);
        verify(store).countConnectedUsers(7L);
    }

    @Test
    void settingsUseTheSupabaseSsoMetadataAndAssertionEndpoints() {
        when(store.team(7))
                .thenReturn(
                        Optional.of(
                                new CompanySsoStore.Connection(
                                        connectionId, 7, provider, false, 1, false, null)));
        when(store.providerEntityId(provider)).thenReturn(Optional.of("urn:example:company"));
        var settings = service.settings(original());
        assertThat(settings.providerEntityId()).isEqualTo("urn:example:company");
        assertThat(settings.entityId())
                .isEqualTo("https://project.supabase.co/auth/v1/sso/saml/metadata");
        assertThat(settings.acsUrl()).isEqualTo("https://project.supabase.co/auth/v1/sso/saml/acs");
    }

    @Test
    void productionAdvertisesTheCustomSamlDomainWithoutChangingTheJwtIssuer() {
        String issuer = "https://rficokptxxxxtyzcvgmx.supabase.co/auth/v1";
        supabase.setIssuer(issuer);
        var settings = service.settings(original());
        assertThat(settings.entityId())
                .isEqualTo("https://auth.stirling.com/auth/v1/sso/saml/metadata");
        assertThat(settings.acsUrl()).isEqualTo("https://auth.stirling.com/auth/v1/sso/saml/acs");
        assertThat(supabase.getIssuer()).isEqualTo(issuer);
    }

    @Test
    void onlyTheTestingLeaderSeesThePendingWorkAccount() {
        testedBy(9L);
        assertThat(service.settings(original()).testedEmail()).isNull();
        testedBy(4L);
        var settings = service.settings(original());
        assertThat(settings.tested()).isTrue();
        assertThat(settings.testedEmail()).isEqualTo("company@example.com");
        assertThat(settings.active()).isFalse();
    }

    @Test
    void retestingCannotReplaceTheLeadersLinkedIdentity() {
        connection(false, 1);
        attempt(4L, 1, now.plusSeconds(600));
        when(store.userBinding(4))
                .thenReturn(Optional.of(new CompanySsoStore.Binding(UUID.randomUUID(), 4, 7)));

        assertThatThrownBy(() -> service.complete(token, saml(provider), original()))
                .hasMessageContaining("already has a company identity");
        verify(store, never()).bind(any(), anyLong(), anyLong());
        verify(store, never()).tested(any(), any(), any());
    }

    @Test
    void evenALeaderCannotReplaceAnActiveConnection() {
        when(store.reserveDraft(7L))
                .thenThrow(new CompanySsoException("CONNECTION_ACTIVE", "active SSO connection"));
        assertThatThrownBy(() -> service.save(original(), "metadata"))
                .hasMessageContaining("active SSO connection");
        verify(admin, never()).save(any(), any(), any());
        verify(store, never()).save(any(), any());
    }

    @Test
    void deletedOriginalAccountCannotManageSso() {
        when(supabaseUsers.findLinkedUser(originalAuth)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.settings(original())).hasMessageContaining("existing");
        assertThatThrownBy(() -> service.save(original(), "metadata"))
                .hasMessageContaining("existing");
        verify(store, never()).reserveDraft(anyLong());
    }

    @Test
    void retryAfterLostCreateResponseReusesOnlyTheReservedProvider() {
        var draft = new CompanySsoStore.Connection(connectionId, 7, null, false, 1, false, null);
        String key = "stirling-" + connectionId;
        when(store.reserveDraft(7L)).thenReturn(draft);
        when(admin.save(null, key, "metadata"))
                .thenThrow(new CompanySsoException("PROVIDER_SAVE_FAILED", "lost response"));
        assertThatThrownBy(() -> service.save(original(), "metadata"))
                .hasMessageContaining("lost response");
        verify(store, never()).save(any(), any());

        when(store.createdProvider(key)).thenReturn(Optional.of(provider));
        when(admin.save(provider, key, "metadata")).thenReturn(provider);
        service.save(original(), "metadata");
        verify(store).save(draft, provider);
        verify(admin).save(null, key, "metadata");
    }

    @Test
    void changedDraftCannotWriteRemoteMetadata() {
        connection(false, 1);
        var draft = store.team(7L).orElseThrow();
        when(store.reserveDraft(7L)).thenReturn(draft);
        org.mockito.Mockito.doThrow(new CompanySsoException("CONNECTION_CHANGED", "changed"))
                .when(store)
                .lockDraft(draft);
        assertThatThrownBy(() -> service.save(original(), "metadata"))
                .hasMessageContaining("changed");
        verify(admin, never()).save(any(), any(), any());
    }

    @Test
    void emailSubjectCannotCreateASecondAccountOrConsumeASeat() {
        when(store.hasNonEmailSubject(auth, provider)).thenReturn(false);
        assertThatThrownBy(() -> service.complete(token, saml(provider), null))
                .hasMessageContaining("persistent NameID");
        verify(users, never()).saveAndFlush(any());
        verify(seats, never()).claimEnterpriseSeat(anyLong());
        verify(store, never()).bind(any(), anyLong(), anyLong());
    }

    @Test
    void emailSubjectCannotPassSetupOrActivateAnOlderTest() {
        connection(false, 1);
        attempt(4L, 1, now.plusSeconds(600));
        when(store.hasNonEmailSubject(auth, provider)).thenReturn(false);
        assertThatThrownBy(() -> service.complete(token, saml(provider), original()))
                .hasMessageContaining("persistent NameID");
        verify(store, never()).tested(any(), any(), any());
        testedBy(4L);
        assertThatThrownBy(() -> service.activate(original(), connectionId, 1))
                .hasMessageContaining("persistent NameID");
        verify(store, never()).bind(any(), anyLong(), anyLong());
    }

    @Test
    void emailMatchRequiresOriginalAccountProof() {
        when(users.findByEmailIgnoreCase("company@example.com")).thenReturn(Optional.of(user));
        assertThatThrownBy(() -> service.complete(token, saml(provider), null))
                .isInstanceOf(CompanySsoException.class)
                .hasMessageContaining("existing Stirling account");
        verify(store, never()).bind(any(), anyLong(), anyLong());
        verify(users, never()).saveAndFlush(any());
    }

    @Test
    void connectionProofPreservesTheOriginalLeaderAccountAndBillingIdentity() {
        connection(false, 1);
        attempt(4L, 1, now.plusSeconds(600));
        assertThat(service.complete(token, saml(provider), original()).active()).isFalse();
        assertThat(user.getId()).isEqualTo(4L);
        assertThat(user.getSupabaseId()).isEqualTo(originalAuth);
        assertThat(user.getEmail()).isEqualTo("existing@example.com");
        assertThat(membership.getRole()).isEqualTo(TeamRole.LEADER);
        verify(store, never()).bind(any(), anyLong(), anyLong());
        verify(store, never()).admit(any(), anyLong(), anyLong(), anyLong());
        verify(store).consume(any());
        verify(seats, never()).claimEnterpriseSeat(anyLong());
    }

    @Test
    void signedInLeaderCanSetUpSsoWithoutRepeatingPrimaryLogin() {
        var signedIn = originalAt(now.minusSeconds(3600));
        connection(false, 1);
        var draft = store.team(7L).orElseThrow();
        when(store.reserveDraft(7L)).thenReturn(draft);
        when(admin.save(provider, "stirling-" + connectionId, "metadata")).thenReturn(provider);
        service.save(signedIn, "metadata");
        verify(store).save(any(), any());
        service.start(connectionId, signedIn);
        attempt(4L, 1, now.plusSeconds(600));
        service.complete(token, saml(provider), signedIn);
        verify(store)
                .tested(
                        any(),
                        eq(session),
                        eq(new CompanySsoStore.TestResult(4L, auth, "company@example.com")));
        testedBy(4L);
        assertThat(service.settings(signedIn).tested()).isTrue();
        service.activate(signedIn, connectionId, 1);
        verify(store).bind(auth, 4, 7);
        verify(store, never()).setRequired(any(), anyBoolean());
        verify(store).activate(any());
    }

    @Test
    void draftCallbackRequiresTheSameSignedInLeaderAndCurrentRole() {
        connection(false, 1);
        attempt(4L, 1, now.plusSeconds(600));
        assertThatThrownBy(() -> service.complete(token, saml(provider), null))
                .hasMessageContaining("team leader");
        attempt(99L, 1, now.plusSeconds(600));
        assertThatThrownBy(() -> service.complete(token, saml(provider), original()))
                .hasMessageContaining("started this connection");
        attempt(4L, 1, now.plusSeconds(600));
        membership.setRole(TeamRole.MEMBER);
        assertThatThrownBy(() -> service.complete(token, saml(provider), original()))
                .hasMessageContaining("Only a team leader");
        verify(store, never()).bind(any(), anyLong(), anyLong());
        verify(store, never()).tested(any(), any(), any());
    }

    @Test
    void activeMemberMustVerifyTheMatchingAccountAfterSignIn() {
        assertThatThrownBy(() -> service.complete(token, saml(provider), original()))
                .hasMessageContaining("work email");
        verify(store, never()).bind(any(), anyLong(), anyLong());
        verify(store, never()).admit(any(), anyLong(), anyLong(), anyLong());

        user.setEmail("Company@example.com");
        assertThat(service.complete(token, saml(provider), original()).active()).isTrue();
        verify(store).bind(auth, 4, 7);
        verify(store).admit(session, 4, 7, 10);
        verify(seats, never()).claimEnterpriseSeat(anyLong());
    }

    @Test
    void activeMemberLinkingStillRequiresFreshProof() {
        attempt(4L, 1, now.plusSeconds(600));
        user.setEmail("company@example.com");
        assertThatThrownBy(() -> service.complete(token, saml(provider), null))
                .hasMessageContaining("again");
        var oldLogin = originalAt(now.minusSeconds(3600));
        assertThatThrownBy(() -> service.start(connectionId, oldLogin))
                .hasMessageContaining("again");
        assertThatThrownBy(() -> service.complete(token, saml(provider), oldLogin))
                .hasMessageContaining("again");
        verify(store, never()).bind(any(), anyLong(), anyLong());
    }

    @Test
    void changedMetadataExpiredAttemptsAndWrongProvidersCannotAdmit() {
        connection(true, 2);
        assertThatThrownBy(() -> service.complete(token, saml(provider), null))
                .hasMessageContaining("again");
        connection(true, 1);
        attempt(null, 1, now.minusSeconds(1));
        assertThatThrownBy(() -> service.complete(token, saml(provider), null))
                .hasMessageContaining("again");
        attempt(null, 1, now.plusSeconds(600));
        assertThatThrownBy(() -> service.complete(token, saml(UUID.randomUUID()), null))
                .hasMessageContaining("company's SSO");
        verify(store, never()).admit(any(), anyLong(), anyLong(), anyLong());
    }

    @Test
    void removalDuringConversionInvalidatesOriginalAccountProof() {
        attempt(4L, 1, now.plusSeconds(600));
        when(memberships.findByTeamIdAndUserId(7L, 4L)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.complete(token, saml(provider), original()))
                .hasMessageContaining("belongs to this team");
        verify(store, never()).bind(any(), anyLong(), anyLong());
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void formerCompanyCannotDisplaceAnotherTeamsMembership(
            boolean invitationCommittedDuringSignIn) {
        Team other = new Team();
        other.setId(9L);
        user.setTeam(other);
        when(teamExtensions.isPersonal(other)).thenReturn(invitationCommittedDuringSignIn);
        when(store.lockWorkspace(4L, 9L)).thenReturn(!invitationCommittedDuringSignIn);
        when(store.binding(auth)).thenReturn(Optional.of(new CompanySsoStore.Binding(auth, 4, 7)));
        when(memberships.findByTeamIdAndUserId(7L, 4L)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.complete(token, saml(provider), null))
                .hasMessageContaining("another team");
        assertThat(user.getTeam()).isSameAs(other);
        verify(seats, never()).claimEnterpriseSeat(anyLong());
        verify(store, never()).admit(any(), anyLong(), anyLong(), anyLong());
    }

    @Test
    void rejoiningRequiresANewSessionAndDoesNotRestoreLeadership() {
        Team home = new Team();
        home.setId(9L);
        user.setTeam(home);
        when(teamExtensions.isPersonal(home)).thenReturn(true);
        when(store.lockWorkspace(4L, 9L)).thenReturn(true);
        user.addAuthority(new Authority(Role.USER.getRoleId(), user));
        when(store.binding(auth)).thenReturn(Optional.of(new CompanySsoStore.Binding(auth, 4, 7)));
        when(memberships.findByTeamIdAndUserId(7L, 4L)).thenReturn(Optional.empty());
        when(seats.claimEnterpriseSeat(7L)).thenReturn(1);
        when(memberships.saveAndFlush(any()))
                .thenAnswer(
                        call -> {
                            TeamMembership joined = call.getArgument(0);
                            assertThat(joined.getRole()).isEqualTo(TeamRole.MEMBER);
                            joined.setMembershipId(20L);
                            return joined;
                        });
        service.complete(token, saml(provider), null);
        assertThat(user.getRolesAsString()).isEqualTo(Role.PRO_USER.getRoleId());
        verify(store).admit(session, 4, 7, 20);
        when(store.sessionUsed(session)).thenReturn(true);
        assertThatThrownBy(() -> service.complete(token, saml(provider), null))
                .hasMessageContaining("fresh company sign-in");
    }

    @Test
    void onlyTheLeaderWhoTestedThisRevisionCanActivate() {
        when(supabaseUsers.findLinkedUser(originalAuth)).thenReturn(Optional.of(user));
        testedBy(4L);
        assertThatThrownBy(() -> service.activate(original(), connectionId, 2))
                .hasMessageContaining("Reload");
        assertThatThrownBy(() -> service.activate(original(), UUID.randomUUID(), 1))
                .hasMessageContaining("Reload");
        testedBy(99L);
        assertThatThrownBy(() -> service.activate(original(), connectionId, 1))
                .hasMessageContaining("Test SSO");
        verify(store, never()).activate(any());
        testedBy(4L);
        service.activate(original(), connectionId, 1);
        verify(store).activate(any());
    }

    @Test
    void requiringSsoForgetsEveryMembersSignInOnceItCommits() {
        var cache = mock(SignInCache.class);
        ReflectionTestUtils.setField(service, "signInCache", cache);
        when(memberships.findByTeamId(7L)).thenReturn(List.of(membership));
        connection(true, 1);
        var jwt = saml(provider);
        when(policy.resolve(jwt)).thenReturn(Optional.of(user));
        TransactionSynchronizationManager.initSynchronization();
        try {
            service.setRequired(jwt, connectionId, 1, true);
            verify(cache, never()).usersChanged(any());
            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(TransactionSynchronization::afterCommit);
            verify(cache).usersChanged(List.of(user.getId()));
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void onlyALeaderUsingLiveSsoCanChangeThePolicy() {
        assertThatThrownBy(() -> service.setRequired(original(), connectionId, 1, true))
                .hasMessageContaining("Sign in with company SSO");
        var jwt = saml(provider);
        when(policy.resolve(jwt)).thenReturn(Optional.of(user));
        assertThat(service.settings(jwt).canChangePolicy()).isTrue();
        membership.setRole(TeamRole.MEMBER);
        assertThatThrownBy(() -> service.setRequired(jwt, connectionId, 1, true))
                .hasMessageContaining("Only a team leader");
        membership.setRole(TeamRole.LEADER);
        connection(false, 1);
        assertThatThrownBy(() -> service.setRequired(jwt, connectionId, 1, true))
                .hasMessageContaining("Reload");
        verify(store, never()).setRequired(any(), anyBoolean());
        connection(true, 1);
        service.setRequired(jwt, connectionId, 1, true);
        verify(store).setRequired(any(), eq(true));
        var required =
                new CompanySsoStore.Connection(connectionId, 7, provider, true, 2, true, null);
        when(store.team(7)).thenReturn(Optional.of(required));
        assertThat(service.settings(jwt).canChangePolicy()).isTrue();
        assertThatThrownBy(() -> service.setRequired(original(), connectionId, 2, false))
                .hasMessageContaining("Sign in with company SSO");
        assertThatThrownBy(() -> service.setRequired(jwt, connectionId, 1, false))
                .hasMessageContaining("Reload");
        assertThatThrownBy(() -> service.setRequired(jwt, connectionId, 2, true))
                .hasMessageContaining("Reload");
        verify(store, never()).setRequired(any(), eq(false));
        service.setRequired(jwt, connectionId, 2, false);
        verify(store).setRequired(required, false);
        expireEnterprise();
        assertThatThrownBy(() -> service.setRequired(jwt, connectionId, 2, false))
                .hasMessageContaining("active Enterprise");
    }

    @Test
    void membersCannotConfigureOrActivateCompanySso() {
        when(supabaseUsers.findLinkedUser(originalAuth)).thenReturn(Optional.of(user));
        membership.setRole(TeamRole.MEMBER);
        assertThatThrownBy(() -> service.settings(original()))
                .hasMessageContaining("Only a team leader");
        verify(store, never()).providerEntityId(any());
        assertThatThrownBy(() -> service.activate(original(), connectionId, 1))
                .hasMessageContaining("Only a team leader");
        assertThatThrownBy(() -> service.save(original(), "metadata"))
                .hasMessageContaining("Only a team leader");
        verify(store, never()).activate(any());
        verify(store, never()).save(any(), any());
    }

    @Test
    void freshProofFromAnotherTeamCannotConnectAnAccount() {
        when(supabaseUsers.findLinkedUser(originalAuth)).thenReturn(Optional.of(user));
        Team other = new Team();
        other.setId(8L);
        user.setTeam(other);
        assertThatThrownBy(() -> service.complete(token, saml(provider), original()))
                .hasMessageContaining("belongs to this team");
        verify(store, never()).bind(any(), anyLong(), anyLong());
    }

    private Jwt original() {
        return originalAt(now);
    }

    private Jwt originalAt(Instant login) {
        return Jwt.withTokenValue("original")
                .header("alg", "RS256")
                .subject(originalAuth.toString())
                .claim(
                        "amr",
                        List.of(Map.of("method", "password", "timestamp", login.getEpochSecond())))
                .build();
    }

    @Test
    void expiryAtSeatClaimBlocksAdmissionEvenWhenFreeSeatsRemain() {
        when(store.binding(auth)).thenReturn(Optional.of(new CompanySsoStore.Binding(auth, 4, 7)));
        when(memberships.findByTeamIdAndUserId(7L, 4L)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.complete(token, saml(provider), null))
                .hasMessageContaining("Enterprise access");
        verify(store, never()).admit(any(), anyLong(), anyLong(), anyLong());
    }

    @ParameterizedTest
    @ValueSource(strings = {"trial", "payment_pending", "active"})
    void currentEnterpriseAccessUnlocksSetupAndActivation(String status) {
        connection(false, 1);
        if (!status.equals("trial")) {
            deal.setStage(
                    status.equals("active")
                            ? ProcurementDeal.STAGE_LIVE
                            : ProcurementDeal.STAGE_PAYMENT);
            deal.setAcceptedQuoteId(9L);
            deal.setEnterprisePeriodStart(deal.getTrialStartedAt());
            deal.setEnterprisePeriodEnd(deal.getTrialEndsAt().plusYears(1));
            deal.setEnterpriseAccessUntil(deal.getTrialEndsAt());
            ProcurementQuote quote = new ProcurementQuote();
            quote.setDealId(3L);
            when(quotes.findById(9L)).thenReturn(Optional.of(quote));
        }
        assertThat(service.settings(original()).eligible()).isTrue();
        var draft = store.team(7L).orElseThrow();
        when(store.reserveDraft(7L)).thenReturn(draft);
        when(admin.save(provider, "stirling-" + connectionId, "metadata")).thenReturn(provider);
        service.save(original(), "metadata");
        verify(store).save(any(), any());
        testedBy(4L);
        service.activate(original(), connectionId, 1);
        verify(store).activate(any());
    }

    @ParameterizedTest
    @ValueSource(strings = {"none", "expired", "future"})
    void missingOrInactiveEnterpriseAccessCannotConfigureTestOrActivate(String status) {
        connection(false, 1);
        switch (status) {
            case "none" -> when(deals.findByTeamId(7L)).thenReturn(Optional.empty());
            case "expired" -> expireEnterprise();
            case "future" -> deal.setTrialStartedAt(deal.getTrialEndsAt().minusMinutes(1));
            default -> throw new IllegalArgumentException(status);
        }
        assertThat(service.settings(original()).eligible()).isFalse();
        assertThatThrownBy(() -> service.save(original(), "metadata"))
                .hasMessageContaining("active Enterprise");
        assertThatThrownBy(() -> service.start(connectionId, original()))
                .hasMessageContaining("active Enterprise");
        assertThatThrownBy(() -> service.activate(original(), connectionId, 1))
                .hasMessageContaining("active Enterprise");
        verify(admin, never()).save(any(), any(), any());
        verify(store, never()).start(any(), any(), any(), any());
        verify(store, never()).activate(any());
    }

    @Test
    void expiryDuringDraftTestBlocksAccountBinding() {
        connection(false, 1);
        service.start(connectionId, original());
        expireEnterprise();
        attempt(4L, 1, now.plusSeconds(600));
        assertThatThrownBy(() -> service.complete(token, saml(provider), null))
                .hasMessageContaining("active Enterprise");
        verify(store, never()).bind(any(), anyLong(), anyLong());
        verify(store, never()).admit(any(), anyLong(), anyLong(), anyLong());
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void expiryPreservesActiveSettingsAndExistingMemberSignInOrConversion(boolean connected) {
        expireEnterprise();
        if (connected) {
            when(store.binding(auth))
                    .thenReturn(Optional.of(new CompanySsoStore.Binding(auth, 4, 7)));
        } else {
            user.setEmail("company@example.com");
        }
        var settings = service.settings(original());
        assertThat(settings.eligible()).isFalse();
        assertThat(settings.active()).isTrue();
        assertThat(settings.connectionId()).isEqualTo(connectionId);
        service.start(connectionId, null);
        assertThat(service.complete(token, saml(provider), connected ? null : original()).active())
                .isTrue();
        verify(store).admit(session, 4, 7, 10);
        verify(seats, never()).claimEnterpriseSeat(anyLong());
    }

    @Test
    void expiryDuringNewEmployeeLoginBlocksProvisioning() {
        service.start(connectionId, null);
        expireEnterprise();
        assertThatThrownBy(() -> service.complete(token, saml(provider), null))
                .hasMessageContaining("active Enterprise");
        verify(users, never()).saveAndFlush(any());
        verify(seats, never()).claimEnterpriseSeat(anyLong());
        verify(store, never()).admit(any(), anyLong(), anyLong(), anyLong());
    }

    @Test
    void newEmployeesJoinAnEntitledTeamAsMembers() {
        when(users.saveAndFlush(any()))
                .thenAnswer(
                        call -> {
                            User created = call.getArgument(0);
                            created.setId(5L);
                            return created;
                        });
        when(seats.claimEnterpriseSeat(7L)).thenReturn(1);
        when(memberships.saveAndFlush(any()))
                .thenAnswer(
                        call -> {
                            TeamMembership joined = call.getArgument(0);
                            assertThat(joined.getRole()).isEqualTo(TeamRole.MEMBER);
                            assertThat(joined.getTeam()).isEqualTo(team);
                            joined.setMembershipId(20L);
                            return joined;
                        });
        service.complete(token, saml(provider), null);
        verify(store).bind(auth, 5, 7);
        verify(store).admit(session, 5, 7, 20);
    }

    @Test
    void removedMemberCannotRejoinUntilEnterpriseAccessIsRenewed() {
        when(store.binding(auth)).thenReturn(Optional.of(new CompanySsoStore.Binding(auth, 4, 7)));
        when(memberships.findByTeamIdAndUserId(7L, 4L)).thenReturn(Optional.empty());
        expireEnterprise();
        assertThatThrownBy(() -> service.complete(token, saml(provider), null))
                .hasMessageContaining("active Enterprise");
        verify(seats, never()).claimEnterpriseSeat(anyLong());
        verify(store, never()).admit(any(), anyLong(), anyLong(), anyLong());
        deal.setTrialEndsAt(LocalDateTime.ofInstant(now.plusSeconds(3600), ZoneOffset.UTC));
        when(seats.claimEnterpriseSeat(7L)).thenReturn(1);
        when(memberships.saveAndFlush(any()))
                .thenAnswer(
                        call -> {
                            TeamMembership joined = call.getArgument(0);
                            joined.setMembershipId(20L);
                            return joined;
                        });
        service.complete(token, saml(provider), null);
        verify(store).admit(session, 4, 7, 20);
    }

    @Test
    void rolloutSwitchStillBlocksSetupForEntitledTeams() {
        properties.setEnabled(false);
        var settings = service.settings(original());
        assertThat(settings.available()).isFalse();
        assertThat(settings.eligible()).isFalse();
        assertThat(settings.active()).isTrue();
        assertThatThrownBy(() -> service.save(original(), "metadata"))
                .hasMessageContaining("unavailable");
        assertThatThrownBy(() -> service.activate(original(), connectionId, 1))
                .hasMessageContaining("unavailable");
        verify(admin, never()).save(any(), any(), any());
        verify(store, never()).activate(any());
    }

    private void expireEnterprise() {
        deal.setTrialEndsAt(LocalDateTime.ofInstant(now.minusSeconds(1), ZoneOffset.UTC));
    }

    private void testedBy(long id) {
        var result = new CompanySsoStore.TestResult(id, auth, "company@example.com");
        when(store.team(7))
                .thenReturn(
                        Optional.of(
                                new CompanySsoStore.Connection(
                                        connectionId, 7, provider, false, 1, false, result)));
    }

    private void connection(boolean active, int revision) {
        var connection =
                new CompanySsoStore.Connection(
                        connectionId, 7, provider, active, revision, false, null);
        when(store.connection(connectionId)).thenReturn(Optional.of(connection));
        when(store.team(7)).thenReturn(Optional.of(connection));
    }

    private void attempt(Long originalUser, int revision, Instant expiry) {
        when(store.lockAttempt(any()))
                .thenReturn(
                        new CompanySsoStore.Attempt(
                                "hash",
                                connectionId,
                                revision,
                                originalUser,
                                now.minusSeconds(2),
                                expiry));
    }

    private Jwt saml(UUID usedProvider) {
        return Jwt.withTokenValue("test")
                .header("alg", "RS256")
                .subject(auth.toString())
                .claim("session_id", session.toString())
                .claim("email", "company@example.com")
                .claim(
                        "amr",
                        List.of(
                                Map.of(
                                        "method",
                                        "sso/saml",
                                        "provider",
                                        usedProvider.toString(),
                                        "timestamp",
                                        now.getEpochSecond())))
                .build();
    }
}
