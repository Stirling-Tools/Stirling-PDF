package stirling.software.proprietary.security.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.lang.reflect.Field;
import java.time.Instant;
import java.util.Collections;
import java.util.Map;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserRequest;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserService;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.oidc.IdTokenClaimNames;
import org.springframework.security.oauth2.core.oidc.OidcIdToken;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.security.model.User;

@ExtendWith(MockitoExtension.class)
class CustomOAuth2UserServiceTest {

    @Mock private UserService userService;
    @Mock private LoginAttemptService loginAttemptService;
    @Mock private OidcUserRequest userRequest;

    @Test
    void localPasswordAccountIsRefusedWithItsOwnCode() throws Exception {
        CustomOAuth2UserService service = service();
        OidcIdToken idToken = idToken("jane@example.com");
        stubDelegate(service, idToken);
        when(userRequest.getClientRegistration()).thenReturn(registration());
        User local = new User();
        local.setUsername("jane@example.com");
        when(userService.findByUsernameIgnoreCase("jane@example.com"))
                .thenReturn(Optional.of(local));
        when(loginAttemptService.isBlocked("jane@example.com")).thenReturn(false);
        when(userService.hasPassword("jane@example.com")).thenReturn(true);
        when(userService.isSsoAuthenticationTypeByUsername("jane@example.com")).thenReturn(false);

        assertThatThrownBy(() -> service.loadUser(userRequest))
                .isInstanceOfSatisfying(
                        OAuth2AuthenticationException.class,
                        e ->
                                assertThat(e.getError().getErrorCode())
                                        .isEqualTo("userAlreadyExistsWeb"));
    }

    @Test
    void ssoAccountWithAPasswordSignsIn() throws Exception {
        CustomOAuth2UserService service = service();
        OidcIdToken idToken = idToken("jane@example.com");
        stubDelegate(service, idToken);
        when(userRequest.getClientRegistration()).thenReturn(registration());
        when(userRequest.getIdToken()).thenReturn(idToken);
        User local = new User();
        local.setUsername("jane@example.com");
        when(userService.findByUsernameIgnoreCase("jane@example.com"))
                .thenReturn(Optional.of(local));
        when(loginAttemptService.isBlocked("jane@example.com")).thenReturn(false);
        when(userService.hasPassword("jane@example.com")).thenReturn(true);
        when(userService.isSsoAuthenticationTypeByUsername("jane@example.com")).thenReturn(true);

        OidcUser user = service.loadUser(userRequest);

        assertThat(user.getName()).isEqualTo("jane@example.com");
    }

    @Test
    void providerErrorKeepsItsCode() throws Exception {
        CustomOAuth2UserService service = service();
        OidcUserService delegate = mock(OidcUserService.class);
        when(delegate.loadUser(any()))
                .thenThrow(
                        new OAuth2AuthenticationException(
                                new OAuth2Error("invalid_user_info_response")));
        setDelegate(service, delegate);
        when(userRequest.getClientRegistration()).thenReturn(registration());

        assertThatThrownBy(() -> service.loadUser(userRequest))
                .isInstanceOfSatisfying(
                        OAuth2AuthenticationException.class,
                        e ->
                                assertThat(e.getError().getErrorCode())
                                        .isEqualTo("invalid_user_info_response"));
    }

    @Test
    void lockedAccountIsReportedAsLocked() throws Exception {
        CustomOAuth2UserService service = service();
        OidcIdToken idToken = idToken("jane@example.com");
        stubDelegate(service, idToken);
        when(userRequest.getClientRegistration()).thenReturn(registration());
        User local = new User();
        local.setUsername("jane@example.com");
        when(userService.findByUsernameIgnoreCase("jane@example.com"))
                .thenReturn(Optional.of(local));
        when(loginAttemptService.isBlocked("jane@example.com")).thenReturn(true);

        assertThatThrownBy(() -> service.loadUser(userRequest))
                .isInstanceOfSatisfying(
                        OAuth2AuthenticationException.class,
                        e -> assertThat(e.getError().getErrorCode()).isEqualTo("locked"));
    }

    @Test
    void missingUsernameClaimHasItsOwnCode() throws Exception {
        CustomOAuth2UserService service = service();
        OidcIdToken idToken =
                new OidcIdToken(
                        "raw-token",
                        Instant.now(),
                        Instant.now().plusSeconds(300),
                        Map.of(
                                IdTokenClaimNames.SUB,
                                "provider-sub",
                                IdTokenClaimNames.ISS,
                                "https://idp.example.com"));
        stubDelegate(service, idToken);
        when(userRequest.getClientRegistration()).thenReturn(registration());

        assertThatThrownBy(() -> service.loadUser(userRequest))
                .isInstanceOfSatisfying(
                        OAuth2AuthenticationException.class,
                        e -> {
                            assertThat(e.getError().getErrorCode())
                                    .isEqualTo("missingUsernameClaim");
                            assertThat(e.getError().getDescription()).contains("'email'");
                        });
        verify(userService, never()).findByUsernameIgnoreCase(any());
    }

    @Test
    void providerRejectingTheMissingUsernameClaimHasItsOwnCode() throws Exception {
        CustomOAuth2UserService service = service();
        OidcUserService delegate = mock(OidcUserService.class);
        when(delegate.loadUser(any()))
                .thenThrow(
                        new IllegalArgumentException("Attribute value for 'email' cannot be null"));
        setDelegate(service, delegate);
        when(userRequest.getClientRegistration()).thenReturn(registration());
        when(userRequest.getIdToken())
                .thenReturn(
                        new OidcIdToken(
                                "raw-token",
                                Instant.now(),
                                Instant.now().plusSeconds(300),
                                Map.of(
                                        IdTokenClaimNames.SUB,
                                        "provider-sub",
                                        IdTokenClaimNames.ISS,
                                        "https://idp.example.com")));

        assertThatThrownBy(() -> service.loadUser(userRequest))
                .isInstanceOfSatisfying(
                        OAuth2AuthenticationException.class,
                        e ->
                                assertThat(e.getError().getErrorCode())
                                        .isEqualTo("missingUsernameClaim"));
    }

    private CustomOAuth2UserService service() {
        ApplicationProperties.Security.OAUTH2 props = new ApplicationProperties.Security.OAUTH2();
        props.setEnabled(true);
        props.setUseAsUsername("email");
        return new CustomOAuth2UserService(props, userService, loginAttemptService);
    }

    private static OidcIdToken idToken(String email) {
        return new OidcIdToken(
                "raw-token",
                Instant.now(),
                Instant.now().plusSeconds(300),
                Map.of(
                        IdTokenClaimNames.SUB,
                        "provider-sub",
                        IdTokenClaimNames.ISS,
                        "https://idp.example.com",
                        "email",
                        email));
    }

    private static ClientRegistration registration() {
        return ClientRegistration.withRegistrationId("keycloak")
                .clientId("client-id")
                .clientSecret("client-secret")
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .redirectUri("https://app.example.com/login/oauth2/code/keycloak")
                .authorizationUri("https://idp.example.com/authorize")
                .tokenUri("https://idp.example.com/token")
                .jwkSetUri("https://idp.example.com/keys")
                .build();
    }

    private static void stubDelegate(CustomOAuth2UserService service, OidcIdToken idToken)
            throws Exception {
        OidcUserService delegate = mock(OidcUserService.class);
        when(delegate.loadUser(any()))
                .thenReturn(
                        new DefaultOidcUser(
                                Collections.emptyList(), idToken, IdTokenClaimNames.SUB));
        setDelegate(service, delegate);
    }

    private static void setDelegate(CustomOAuth2UserService service, OidcUserService delegate)
            throws Exception {
        Field field = CustomOAuth2UserService.class.getDeclaredField("delegate");
        field.setAccessible(true);
        field.set(service, delegate);
    }
}
