package stirling.software.proprietary.controller.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import io.quarkus.security.ForbiddenException;
import io.quarkus.security.UnauthorizedException;

import stirling.software.common.model.enumeration.Role;
import stirling.software.common.security.SecurityContextHolder;
import stirling.software.common.security.SimpleGrantedAuthority;
import stirling.software.common.security.UsernamePasswordAuthenticationToken;
import stirling.software.proprietary.config.AuditConfigurationProperties;
import stirling.software.proprietary.repository.PersistentAuditEventRepository;
import stirling.software.proprietary.security.config.EnterpriseEndpointAspect;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.testsupport.forkb.Interceptors;
import stirling.software.proprietary.testsupport.forkb.RolesAllowedEnforcer;

class FleetUsageSecurityTest {

    private UserRepository users;
    private PersistentAuditEventRepository events;
    private FleetUsageController controller;

    @BeforeEach
    void setUp() {
        users = mock(UserRepository.class);
        events = mock(PersistentAuditEventRepository.class);
        // The controller behind the method-security interceptors and an unlicensed enterprise gate.
        controller =
                Interceptors.proxy(
                        FleetUsageController.class,
                        new FleetUsageController(
                                events, users, mock(AuditConfigurationProperties.class)),
                        new RolesAllowedEnforcer(),
                        Interceptors.preAuthorize(),
                        new EnterpriseEndpointAspect(false));
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void adminCanReadWithoutEnterpriseLicense() {
        authenticate("ROLE_ADMIN");
        when(users.countByUsernameNot(Role.INTERNAL_API_USER.getRoleId())).thenReturn(3L);

        assertThat(controller.fleetStats().editorsDeployed()).isEqualTo(3L);
    }

    @Test
    void nonAdminCannotReadInstanceStatistics() {
        authenticate("ROLE_USER");

        assertThatThrownBy(() -> controller.fleetStats()).isInstanceOf(ForbiddenException.class);
        verifyNoInteractions(users, events);
    }

    @Test
    void signedOutCannotReadInstanceStatistics() {
        assertThatThrownBy(() -> controller.fleetStats()).isInstanceOf(UnauthorizedException.class);
        verifyNoInteractions(users, events);
    }

    private void authenticate(String role) {
        SecurityContextHolder.getContext()
                .setAuthentication(
                        new UsernamePasswordAuthenticationToken(
                                "user", null, java.util.List.of(new SimpleGrantedAuthority(role))));
    }
}
