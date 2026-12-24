package stirling.software.proprietary.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.BadCredentialsException;

import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.service.LoginAttemptService;
import stirling.software.proprietary.security.service.UserService;

/** A failure submitted under the decomposed spelling must count against the stored account. */
class CustomAuthenticationFailureHandlerNfcTest {

    @Test
    void recordsTheFailureAgainstTheStoredName() throws Exception {
        LoginAttemptService attempts = mock(LoginAttemptService.class);
        UserService users = mock(UserService.class);

        String stored = "Jos\u00e9";
        String submitted = "Jose\u0301";
        User account = new User();
        account.setUsername(stored);

        when(users.findByUsernameIgnoreCase(stored)).thenReturn(Optional.of(account));
        when(attempts.getRemainingAttempts(stored)).thenReturn(2);
        when(attempts.isBlocked(stored)).thenReturn(false);

        CustomAuthenticationFailureHandler handler =
                new CustomAuthenticationFailureHandler(attempts, users);

        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setParameter("username", submitted);
        request.setRemoteAddr("127.0.0.1");
        MockHttpServletResponse response = new MockHttpServletResponse();

        handler.onAuthenticationFailure(request, response, new BadCredentialsException("bad"));

        verify(attempts).loginFailed(stored);
        assertEquals("/login?error=badCredentials", response.getRedirectedUrl());
    }
}
