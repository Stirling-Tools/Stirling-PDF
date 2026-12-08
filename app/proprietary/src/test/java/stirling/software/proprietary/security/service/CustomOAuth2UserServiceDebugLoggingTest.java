package stirling.software.proprietary.security.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.when;

import java.lang.reflect.Field;
import java.time.Instant;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.security.OAuth2AuthenticationException;
import stirling.software.proprietary.security.oauth2.client.AuthorizationGrantType;
import stirling.software.proprietary.security.oauth2.client.ClientRegistration;
import stirling.software.proprietary.security.oauth2.client.DefaultOidcUser;
import stirling.software.proprietary.security.oauth2.client.IdTokenClaimNames;
import stirling.software.proprietary.security.oauth2.client.OidcIdToken;
import stirling.software.proprietary.security.oauth2.client.OidcUserRequest;
import stirling.software.proprietary.security.oauth2.client.OidcUserService;
import stirling.software.proprietary.testsupport.forkb.LogCapture;

/**
 * Verifies the opt-in OAuth2/OIDC claim-dump diagnostic logging added to {@link
 * CustomOAuth2UserService} for troubleshooting provider misconfiguration (e.g. ADFS not emitting an
 * {@code email} claim).
 */
@ExtendWith(MockitoExtension.class)
class CustomOAuth2UserServiceDebugLoggingTest {

    @Mock private UserService userService;
    @Mock private LoginAttemptService loginAttemptService;
    @Mock private OidcUserRequest userRequest;

    private LogCapture appender;

    @BeforeEach
    void attachLogCapture() {
        // Captures every level, so INFO dumps are seen even if the default config is WARN+.
        appender = LogCapture.of(CustomOAuth2UserService.class);
    }

    @AfterEach
    void detachLogCapture() {
        appender.close();
    }

    @Test
    void whenDebugLoggingOff_failureProducesNoClaimDump() throws Exception {
        ApplicationProperties.Security.OAUTH2 props = oauthProps("email", false);
        CustomOAuth2UserService service =
                new CustomOAuth2UserService(props, userService, loginAttemptService);
        // Provider gave us claims, but no "email" — same shape as the ADFS bug report.
        Map<String, Object> claims = baseClaims();
        claims.put("upn", "jdoe@demarest.com.br");
        replaceDelegateWithStub(service, claims);
        lenient()
                .when(userRequest.getIdToken())
                .thenReturn(new OidcIdToken("token", Instant.now(), Instant.MAX, claims));
        lenient().when(userRequest.getClientRegistration()).thenReturn(stubRegistration());

        assertThrows(OAuth2AuthenticationException.class, () -> service.loadUser(userRequest));

        assertThat(appender.messages())
                .as("no debug dump should appear when debugLogging=false")
                .noneMatch(e -> e.contains("[OAUTH2 DEBUG]"));
    }

    @Test
    void whenDebugLoggingOn_failureDumpsClaimsAndSuggestsAlternative() throws Exception {
        ApplicationProperties.Security.OAUTH2 props = oauthProps("email", true);
        CustomOAuth2UserService service =
                new CustomOAuth2UserService(props, userService, loginAttemptService);
        Map<String, Object> claims = adfsStyleClaims();
        // ADFS-style: no `email`, but `preferred_username` IS a valid UsernameAttribute value.
        claims.put("preferred_username", "jdoe@demarest.com.br");
        // `upn` is NOT in UsernameAttribute, so it must NOT appear in the suggestion hint.
        claims.put("upn", "jdoe@demarest.com.br");
        replaceDelegateWithStub(service, claims);
        lenient()
                .when(userRequest.getIdToken())
                .thenReturn(new OidcIdToken("token", Instant.now(), Instant.MAX, claims));
        lenient().when(userRequest.getClientRegistration()).thenReturn(stubRegistration());

        assertThrows(OAuth2AuthenticationException.class, () -> service.loadUser(userRequest));

        List<String> dumps =
                appender.messages().stream().filter(e -> e.contains("[OAUTH2 DEBUG]")).toList();
        assertThat(dumps).as("expected at least one debug-dump log line").isNotEmpty();

        String combined = String.join("\n", dumps);
        assertThat(combined)
                .contains("Provider registrationId : demarest")
                .contains("Configured useAsUsername: email")
                .contains("preferred_username")
                .contains("upn = jdoe@demarest.com.br")
                .contains("<NULL — this is why login fails>");
        // The hint must include 'preferred_username' (a valid UsernameAttribute value present
        // in the claims) and MUST NOT include 'upn' (not in the UsernameAttribute enum).
        String hintLine =
                combined.lines()
                        .filter(l -> l.contains("Hint:"))
                        .findFirst()
                        .orElseThrow(() -> new AssertionError("no Hint: line in dump"));
        assertThat(hintLine).contains("preferred_username").doesNotContain("upn");
    }

    @Test
    void invalidUseAsUsername_isWrappedAsOAuth2AuthenticationException() {
        // Regression: an earlier draft moved UsernameAttribute.valueOf(...) outside the try/catch,
        // so a typo'd or null useAsUsername leaked as a raw IllegalArgumentException instead of
        // being wrapped, breaking Spring's authentication exception handling. This test pins the
        // post-fix behaviour: valueOf() failures stay inside the guarded section.
        ApplicationProperties.Security.OAUTH2 props = oauthProps("not_a_real_attribute", true);
        CustomOAuth2UserService service =
                new CustomOAuth2UserService(props, userService, loginAttemptService);
        lenient().when(userRequest.getClientRegistration()).thenReturn(stubRegistration());
        // No need to stub the OIDC delegate — control flow shouldn't reach it.

        OAuth2AuthenticationException thrown =
                assertThrows(
                        OAuth2AuthenticationException.class, () -> service.loadUser(userRequest));
        assertThat(thrown.getCause()).isInstanceOf(IllegalArgumentException.class);
        // We deliberately do NOT emit the claim dump in this case (we have no resolved
        // usernameAttributeKey to compare against, and the IllegalArgumentException message
        // already explains the misconfiguration).
        assertThat(appender.messages())
                .as("no claim dump when useAsUsername itself is invalid")
                .noneMatch(e -> e.contains("[OAUTH2 DEBUG]"));
    }

    // ---------- helpers ----------

    private static ApplicationProperties.Security.OAUTH2 oauthProps(
            String useAsUsername, boolean debugLogging) {
        ApplicationProperties.Security.OAUTH2 p = new ApplicationProperties.Security.OAUTH2();
        p.setEnabled(true);
        p.setUseAsUsername(useAsUsername);
        p.setDebugLogging(debugLogging);
        return p;
    }

    private static Map<String, Object> baseClaims() {
        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put(IdTokenClaimNames.SUB, "abc-123");
        claims.put(IdTokenClaimNames.ISS, "https://sts.example.com/adfs");
        claims.put(IdTokenClaimNames.AUD, Collections.singletonList("client-id"));
        claims.put(IdTokenClaimNames.IAT, Instant.now());
        claims.put(IdTokenClaimNames.EXP, Instant.now().plusSeconds(3600));
        claims.put("given_name", "Jane");
        claims.put("family_name", "Doe");
        return claims;
    }

    /**
     * ADFS-style claim set with {@code given_name}/{@code family_name} removed, so the suggestion
     * hint test isolates a single expected UsernameAttribute value.
     */
    private static Map<String, Object> adfsStyleClaims() {
        Map<String, Object> claims = baseClaims();
        claims.remove("given_name");
        claims.remove("family_name");
        return claims;
    }

    private static ClientRegistration stubRegistration() {
        return ClientRegistration.withRegistrationId("demarest")
                .clientId("client-id")
                .clientSecret("client-secret")
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .redirectUri("https://app.example.com/login/oauth2/code/demarest")
                .authorizationUri("https://sts.example.com/adfs/oauth2/authorize")
                .tokenUri("https://sts.example.com/adfs/oauth2/token")
                .jwkSetUri("https://sts.example.com/adfs/discovery/keys")
                .build();
    }

    /**
     * Swap the private {@code delegate} field on {@link CustomOAuth2UserService} for a stub that
     * returns a {@link DefaultOidcUser} built from the supplied claims. Lets us drive the test
     * without standing up a real OIDC provider.
     */
    private void replaceDelegateWithStub(
            CustomOAuth2UserService service, Map<String, Object> claims) throws Exception {
        OidcIdToken idToken =
                new OidcIdToken("raw-token", Instant.now(), Instant.MAX, new HashMap<>(claims));
        DefaultOidcUser delegateUser =
                new DefaultOidcUser(Collections.emptyList(), idToken, IdTokenClaimNames.SUB);
        OidcUserService delegateMock = org.mockito.Mockito.mock(OidcUserService.class);
        when(delegateMock.loadUser(any())).thenReturn(delegateUser);
        Field f = CustomOAuth2UserService.class.getDeclaredField("delegate");
        f.setAccessible(true);
        f.set(service, delegateMock);
    }
}
