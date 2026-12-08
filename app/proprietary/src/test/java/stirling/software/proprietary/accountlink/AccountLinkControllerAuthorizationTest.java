package stirling.software.proprietary.accountlink;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import io.quarkus.security.ForbiddenException;

import jakarta.enterprise.inject.Instance;

import stirling.software.common.security.SecurityContextHolder;
import stirling.software.common.security.SimpleGrantedAuthority;
import stirling.software.common.security.UsernamePasswordAuthenticationToken;
import stirling.software.proprietary.service.OrgOwnerService;
import stirling.software.proprietary.testsupport.forkb.Interceptors;
import stirling.software.proprietary.testsupport.forkb.RolesAllowedEnforcer;

/**
 * Runs the real {@code @PreAuthorize} expressions: {@code /linked} is open to every admin, while
 * the rest of the controller stays with the organisation owner.
 */
class AccountLinkControllerAuthorizationTest {

    private OrgOwnerService orgOwnerService;
    private AccountLinkController secured;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        AccountLinkService service = mock(AccountLinkService.class);
        when(service.isLinked()).thenReturn(true);
        when(service.status()).thenReturn(new AccountLinkService.LinkStatus(true, "d", 1L, null));
        orgOwnerService = mock(OrgOwnerService.class);

        secured =
                Interceptors.proxy(
                        AccountLinkController.class,
                        new AccountLinkController(
                                service,
                                mock(ConnectService.class),
                                mock(LocalUsageService.class),
                                mock(FreeTierUsageService.class),
                                mock(Instance.class)),
                        new RolesAllowedEnforcer(),
                        Interceptors.preAuthorize(Map.of("orgOwnerService", orgOwnerService)));
    }

    @AfterEach
    void clearAuthentication() {
        SecurityContextHolder.clearContext();
    }

    private void signInAs(String role, boolean owner) {
        SecurityContextHolder.getContext()
                .setAuthentication(
                        new UsernamePasswordAuthenticationToken(
                                "someone", "n/a", List.of(new SimpleGrantedAuthority(role))));
        when(orgOwnerService.isCurrentUser(any())).thenReturn(owner);
    }

    @Test
    void anAdminWhoIsNotTheOwnerCanSeeWhetherTheServerIsLinked() {
        signInAs("ROLE_ADMIN", false);

        assertThat(secured.linked().getBody()).isEqualTo(Map.of("linked", true));
    }

    @Test
    void anAdminWhoIsNotTheOwnerStillCannotReadTheFullStatus() {
        signInAs("ROLE_ADMIN", false);

        assertThrows(ForbiddenException.class, () -> secured.status());
    }

    @Test
    void theOwnerCanReadBoth() {
        signInAs("ROLE_ADMIN", true);

        assertThat(secured.linked().getBody()).isEqualTo(Map.of("linked", true));
        assertThat(secured.status().getBody().linked()).isTrue();
    }

    @Test
    void aUserWhoIsNotAnAdminCannotAskEither() {
        signInAs("ROLE_USER", false);

        assertThrows(ForbiddenException.class, () -> secured.linked());
        assertThrows(ForbiddenException.class, () -> secured.status());
    }
}
