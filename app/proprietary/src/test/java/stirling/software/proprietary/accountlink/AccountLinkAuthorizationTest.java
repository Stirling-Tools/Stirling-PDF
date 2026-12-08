package stirling.software.proprietary.accountlink;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import io.quarkus.security.ForbiddenException;
import io.quarkus.security.UnauthorizedException;

import jakarta.enterprise.inject.Instance;

import stirling.software.common.model.enumeration.Role;
import stirling.software.common.security.SecurityContextHolder;
import stirling.software.common.security.SimpleGrantedAuthority;
import stirling.software.common.security.UsernamePasswordAuthenticationToken;
import stirling.software.proprietary.service.OrgOwnerService;
import stirling.software.proprietary.testsupport.forkb.Interceptors;
import stirling.software.proprietary.testsupport.forkb.RolesAllowedEnforcer;
import stirling.software.proprietary.testsupport.web.MockHttpServletRequest;

/** Invokes the method-security interceptors, so role checks cannot be bypassed by a direct call. */
class AccountLinkAuthorizationTest {
    private AccountLinkController controller;
    private AccountLinkService service;
    private ConnectService connectService;
    private OrgOwnerService ownerService;

    @BeforeEach
    void setUp() {
        service = mock(AccountLinkService.class);
        connectService = mock(ConnectService.class);
        ownerService = mock(OrgOwnerService.class);
        @SuppressWarnings("unchecked")
        Instance<UsageSyncService> noSync = mock(Instance.class);
        controller =
                Interceptors.proxy(
                        AccountLinkController.class,
                        new AccountLinkController(
                                service,
                                connectService,
                                mock(LocalUsageService.class),
                                mock(FreeTierUsageService.class),
                                noSync),
                        new RolesAllowedEnforcer(),
                        Interceptors.preAuthorize(
                                java.util.Map.of("orgOwnerService", ownerService)));
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void ownerCanStartRenewalCompleteAndUnlink() throws Exception {
        authenticate(Role.ADMIN);
        when(ownerService.isCurrentUser(any())).thenReturn(true);
        controller.connectStart(null, new MockHttpServletRequest());
        controller.connectReauth(null, new MockHttpServletRequest());
        when(connectService.complete("nonce"))
                .thenReturn(ConnectService.ConnectStatus.of(ConnectService.Phase.LINKED));
        controller.connectComplete(new AccountLinkController.ConnectCompleteRequest("nonce"));
        controller.unlink();
        controller.recheck();
        verify(service).recheck();
        verify(connectService).start(any(), any());
        verify(connectService).startReauth(any());
        verify(connectService).complete("nonce");
        verify(service).unlink();
    }

    @ParameterizedTest
    @EnumSource(value = Role.class, mode = EnumSource.Mode.EXCLUDE, names = "ADMIN")
    void nonAdminRolesAreDeniedEvenIfMarkedAsOwner(Role role) {
        authenticate(role);
        when(ownerService.isCurrentUser(any())).thenReturn(true);
        assertDenied();
    }

    @Test
    void adminWhoDoesNotOwnTheOrganizationIsDenied() {
        authenticate(Role.ADMIN);
        assertDenied();
    }

    @Test
    void formerOwnerIsDeniedImmediatelyAfterOwnershipChanges() throws Exception {
        authenticate(Role.ADMIN);
        when(ownerService.isCurrentUser(any())).thenReturn(true);
        controller.connectReauth(null, new MockHttpServletRequest());
        verify(connectService).startReauth(any());
        clearInvocations(connectService);
        when(ownerService.isCurrentUser(any())).thenReturn(false);
        assertDenied();
    }

    @Test
    void anonymousRequestsAreDenied() {
        SecurityContextHolder.clearContext();
        assertDenied();
    }

    private void assertDenied() {
        assertThatThrownBy(() -> controller.connectStart(null, new MockHttpServletRequest()))
                .isInstanceOfAny(ForbiddenException.class, UnauthorizedException.class);
        assertThatThrownBy(() -> controller.connectReauth(null, new MockHttpServletRequest()))
                .isInstanceOfAny(ForbiddenException.class, UnauthorizedException.class);
        assertThatThrownBy(
                        () ->
                                controller.connectComplete(
                                        new AccountLinkController.ConnectCompleteRequest("nonce")))
                .isInstanceOfAny(ForbiddenException.class, UnauthorizedException.class);
        assertThatThrownBy(() -> controller.unlink())
                .isInstanceOfAny(ForbiddenException.class, UnauthorizedException.class);
        assertThatThrownBy(() -> controller.recheck())
                .isInstanceOfAny(ForbiddenException.class, UnauthorizedException.class);
        assertThatThrownBy(() -> controller.status())
                .isInstanceOfAny(ForbiddenException.class, UnauthorizedException.class);
        assertThatThrownBy(() -> controller.usage())
                .isInstanceOfAny(ForbiddenException.class, UnauthorizedException.class);
        assertThatThrownBy(() -> controller.freeTier())
                .isInstanceOfAny(ForbiddenException.class, UnauthorizedException.class);
        assertThatThrownBy(() -> controller.syncNow())
                .isInstanceOfAny(ForbiddenException.class, UnauthorizedException.class);
        verifyNoInteractions(service, connectService);
    }

    private void authenticate(Role role) {
        SecurityContextHolder.getContext()
                .setAuthentication(
                        new UsernamePasswordAuthenticationToken(
                                "local-user",
                                "unused",
                                List.of(new SimpleGrantedAuthority(role.getRoleId()))));
    }
}
