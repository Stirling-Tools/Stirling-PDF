package stirling.software.proprietary.security.saml2;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;
import static stirling.software.proprietary.testsupport.TestMocks.stubAvailable;

import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import jakarta.enterprise.inject.Instance;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.security.SavedRequest;
import stirling.software.common.security.SecurityContextHolder;
import stirling.software.common.security.UsernamePasswordAuthenticationToken;
import stirling.software.proprietary.security.configuration.ee.KeygenLicenseVerifier.License;
import stirling.software.proprietary.security.configuration.ee.LicenseKeyChecker;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.service.JwtServiceInterface;
import stirling.software.proprietary.security.service.LoginAttemptService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.service.UserLicenseSettingsService;
import stirling.software.proprietary.testsupport.web.MockHttpServletRequest;
import stirling.software.proprietary.testsupport.web.MockHttpServletResponse;
import stirling.software.proprietary.testsupport.web.MockHttpSession;

class SamlEligibilityTest {
    @AfterEach
    void clear() {
        SecurityContextHolder.clearContext();
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    @SuppressWarnings("unchecked")
    void verifiedIdentityDeterminesEligibilityAndDenialClearsTheSession(boolean grandfathered)
            throws Exception {
        User user = new User();
        user.setUsername("verified-user");
        user.setOauthGrandfathered(grandfathered);
        UserService users = mock(UserService.class);
        when(users.usernameExistsIgnoreCase("verified-user")).thenReturn(true);
        when(users.findByUsernameIgnoreCase("verified-user")).thenReturn(Optional.of(user));
        LicenseKeyChecker checker = mock(LicenseKeyChecker.class);
        when(checker.premiumTier()).thenReturn(License.NORMAL);
        Instance<LicenseKeyChecker> provider = mock(Instance.class);
        stubAvailable(provider, checker);
        ApplicationProperties properties = new ApplicationProperties();
        var eligibility = new UserLicenseSettingsService(null, users, properties, provider, null);
        var handler =
                new CustomSaml2AuthenticationSuccessHandler(
                        mock(LoginAttemptService.class),
                        properties.getSecurity().getSaml2(),
                        users,
                        mock(JwtServiceInterface.class),
                        eligibility,
                        properties);
        var principal =
                new CustomSaml2AuthenticatedPrincipal(
                        "verified-user", Map.of(), "name", List.of(), "signed-response");
        var authentication =
                UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of());
        SecurityContextHolder.getContext().setAuthentication(authentication);
        var request = new MockHttpServletRequest();
        request.setParameter("username", "someone-grandfathered");
        var session = (MockHttpSession) request.getSession();
        SavedRequest saved = mock(SavedRequest.class);
        when(saved.getRedirectUrl()).thenReturn("http://localhost/protected");
        session.setAttribute("SPRING_SECURITY_SAVED_REQUEST", saved);
        var response = new MockHttpServletResponse();
        handler.onAuthenticationSuccess(request, response, authentication);
        if (grandfathered) {
            // The base handler's request cache is null now (no chain saves one), so it lands on "/"
            assertThat(response.getRedirectedUrl()).isEqualTo("/");
            assertThat(session.isInvalid()).isFalse();
        } else {
            assertThat(response.getRedirectedUrl()).contains("saml2RequiresLicense=true");
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
            assertThat(session.isInvalid()).isTrue();
        }
        verify(users, never()).findByUsernameIgnoreCase("someone-grandfathered");
    }
}
