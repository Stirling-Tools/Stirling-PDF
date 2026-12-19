package stirling.software.proprietary.security.service;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.saml2.provider.service.web.authentication.logout.Saml2LogoutRequestResolver;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.security.saml2.SamlLogoutRequestStore;

class SsoLogoutServiceTest {

    private final ApplicationProperties props = new ApplicationProperties();

    @Test
    void noClaimMeansNoIdpLogout() {
        SsoLogoutService service = service(null);

        assertThat(service.idpLogoutUrl(new MockHttpServletRequest(), null)).isEmpty();
        assertThat(service.idpLogoutUrl(new MockHttpServletRequest(), "not-a-map")).isEmpty();
        assertThat(service.idpLogoutUrl(new MockHttpServletRequest(), Map.of("type", "ldap")))
                .isEmpty();
    }

    @Test
    void samlClaimWithoutSamlEnabledIsIgnored() {
        assertThat(
                        service(null)
                                .idpLogoutUrl(
                                        new MockHttpServletRequest(),
                                        Map.of("type", "saml2", "nameId", "alice")))
                .isEmpty();
    }

    @Test
    void oidcClaimForUnknownRegistrationIsIgnored() {
        SsoLogoutService service = service(registration("keycloak"));

        assertThat(
                        service.idpLogoutUrl(
                                new MockHttpServletRequest(),
                                SsoLogoutService.oidcClaim("removed-provider", "token")))
                .isEmpty();
    }

    @Test
    void oidcLogoutWithoutIdTokenStillNamesTheClient() {
        SsoLogoutService service = service(registration("keycloak"));

        String url =
                service.idpLogoutUrl(
                                new MockHttpServletRequest(),
                                SsoLogoutService.oidcClaim("keycloak", null))
                        .orElseThrow();

        assertThat(url).startsWith("https://idp.example.com/logout?client_id=stirling-client");
        assertThat(url).doesNotContain("id_token_hint");
    }

    @Test
    void oversizedIdTokenIsDroppedFromTheClaim() {
        String huge = "x".repeat(SsoLogoutService.MAX_ID_TOKEN_HINT + 1);

        assertThat(SsoLogoutService.oidcClaim("keycloak", huge)).containsEntry("idToken", null);
        assertThat(SsoLogoutService.oidcClaim("keycloak", "small"))
                .containsEntry("idToken", "small");
    }

    @Test
    void landingUsesSeparateFrontendOnlyWithAnOverride() {
        props.getSystem().setFrontendUrl("https://app.example.com");
        SsoLogoutService service = service(null);

        assertThat(service.landingUrl(new MockHttpServletRequest(), null))
                .isEqualTo("http://localhost:80/login?logout=true");
        assertThat(service.landingUrl(new MockHttpServletRequest(), "https://api.example.com"))
                .isEqualTo("https://app.example.com/login?logout=true");
    }

    private static ClientRegistration registration(String id) {
        return ClientRegistration.withRegistrationId(id)
                .clientId("stirling-client")
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .redirectUri("{baseUrl}/login/oauth2/code/{registrationId}")
                .authorizationUri("https://idp.example.com/auth")
                .tokenUri("https://idp.example.com/token")
                .providerConfigurationMetadata(
                        Map.of("end_session_endpoint", "https://idp.example.com/logout"))
                .build();
    }

    private SsoLogoutService service(ClientRegistration registration) {
        StaticListableBeanFactory beans = new StaticListableBeanFactory();
        if (registration != null) {
            beans.addBean("registrations", new InMemoryClientRegistrationRepository(registration));
        }
        return new SsoLogoutService(
                props,
                beans.getBeanProvider(Saml2LogoutRequestResolver.class),
                beans.getBeanProvider(SamlLogoutRequestStore.class),
                beans.getBeanProvider(ClientRegistrationRepository.class));
    }
}
