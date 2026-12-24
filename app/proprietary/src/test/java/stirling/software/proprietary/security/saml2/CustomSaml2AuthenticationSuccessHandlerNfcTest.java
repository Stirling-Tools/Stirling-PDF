package stirling.software.proprietary.security.saml2;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.service.JwtServiceInterface;
import stirling.software.proprietary.security.service.LoginAttemptService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.service.UserLicenseSettingsService;

/**
 * The password-account guard must see the account an assertion names, whichever spelling it uses.
 */
class CustomSaml2AuthenticationSuccessHandlerNfcTest {

    @Test
    void decomposedAssertionCannotTakeOverAPasswordAccount() throws Exception {
        UserService users = mock(UserService.class);
        LoginAttemptService attempts = mock(LoginAttemptService.class);
        UserLicenseSettingsService eligibility = mock(UserLicenseSettingsService.class);
        ApplicationProperties properties = new ApplicationProperties();

        String stored = "Jos\u00e9"; // the form the account is stored under
        String asserted = "Jose\u0301"; // the decomposed form an IdP can hand over
        User account = new User();
        account.setUsername(stored);

        when(users.usernameExistsIgnoreCase(stored)).thenReturn(true);
        when(users.findByUsernameIgnoreCase(stored)).thenReturn(Optional.of(account));
        when(eligibility.isSamlEligible(account)).thenReturn(true);
        when(users.hasPassword(stored)).thenReturn(true);
        when(users.isSsoAuthenticationTypeByUsername(stored)).thenReturn(false);

        CustomSaml2AuthenticationSuccessHandler handler =
                new CustomSaml2AuthenticationSuccessHandler(
                        attempts,
                        properties.getSecurity().getSaml2(),
                        users,
                        mock(JwtServiceInterface.class),
                        eligibility,
                        properties);

        CustomSaml2AuthenticatedPrincipal principal =
                new CustomSaml2AuthenticatedPrincipal(
                        asserted, Map.of(), "name-id", List.of(), "assertion");
        UsernamePasswordAuthenticationToken authentication =
                new UsernamePasswordAuthenticationToken(principal, null, List.of());

        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setContextPath("");
        MockHttpServletResponse response = new MockHttpServletResponse();

        handler.onAuthenticationSuccess(request, response, authentication);

        assertEquals(
                "/logout?oAuth2AuthenticationErrorWeb=true",
                response.getRedirectedUrl(),
                "A password account must not be reachable through an assertion naming it");
    }
}
