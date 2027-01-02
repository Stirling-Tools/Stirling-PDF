package stirling.software.proprietary.security.oauth2;

import static org.springframework.security.oauth2.core.AuthorizationGrantType.AUTHORIZATION_CODE;
import static stirling.software.common.util.ProviderUtils.validateProvider;
import static stirling.software.common.util.ValidationUtils.isStringEmpty;

import java.security.PrivateKey;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Lazy;
import org.springframework.core.io.Resource;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.authority.mapping.GrantedAuthoritiesMapper;
import org.springframework.security.oauth2.client.oidc.authentication.OidcIdTokenDecoderFactory;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.registration.ClientRegistrations;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;
import org.springframework.security.oauth2.core.user.OAuth2UserAuthority;
import org.springframework.security.oauth2.jwt.JwtDecoderFactory;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.ApplicationProperties.Security.OAUTH2;
import stirling.software.common.model.ApplicationProperties.Security.OAUTH2.Client;
import stirling.software.common.model.enumeration.UsernameAttribute;
import stirling.software.common.model.oauth2.GitHubProvider;
import stirling.software.common.model.oauth2.GoogleProvider;
import stirling.software.common.model.oauth2.KeycloakProvider;
import stirling.software.common.model.oauth2.Provider;
import stirling.software.proprietary.security.model.Authority;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.model.exception.NoProviderFoundException;
import stirling.software.proprietary.security.saml2.CertificateUtils;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.security.util.RedirectBaseUrl;

@Slf4j
@Configuration
@ConditionalOnProperty(prefix = "security", name = "oauth2.enabled", havingValue = "true")
public class OAuth2Configuration {

    private static final String CALLBACK_PATH = "/login/oauth2/code/";
    public static final String REDIRECT_URI_PATH = "{baseUrl}" + CALLBACK_PATH;

    private final ApplicationProperties applicationProperties;
    @Lazy private final UserService userService;

    public OAuth2Configuration(
            ApplicationProperties applicationProperties, @Lazy UserService userService) {
        this.userService = userService;
        this.applicationProperties = applicationProperties;
        log.info(
                "OAuth2Configuration initialized - OAuth2 enabled: {}",
                applicationProperties.getSecurity().getOauth2().getEnabled());
    }

    @Bean
    public ClientRegistrationRepository clientRegistrationRepository()
            throws NoProviderFoundException {
        logRedirectBaseUrl();
        List<ClientRegistration> registrations = new ArrayList<>();
        githubClientRegistration().ifPresent(registrations::add);
        oidcClientRegistration().ifPresent(registrations::add);
        googleClientRegistration().ifPresent(registrations::add);
        keycloakClientRegistration().ifPresent(registrations::add);

        if (registrations.isEmpty()) {
            log.error("No OAuth2 provider registered - check your OAuth2 configuration");
            throw new NoProviderFoundException("At least one OAuth2 provider must be configured.");
        }

        log.info(
                "OAuth2 ClientRegistrationRepository created with {} provider(s): {}",
                registrations.size(),
                registrations.stream().map(ClientRegistration::getRegistrationId).toList());

        return new InMemoryClientRegistrationRepository(registrations);
    }

    private Optional<ClientRegistration> keycloakClientRegistration() {
        OAUTH2 oauth2 = applicationProperties.getSecurity().getOauth2();

        if (isOAuth2Disabled(oauth2) || isClientInitialised(oauth2)) {
            return Optional.empty();
        }

        Client client = oauth2.getClient();
        KeycloakProvider keycloakClient = client.getKeycloak();
        Provider keycloak =
                new KeycloakProvider(
                        keycloakClient.getIssuer(),
                        keycloakClient.getClientId(),
                        keycloakClient.getClientSecret(),
                        keycloakClient.getScopes(),
                        keycloakClient.getUseAsUsername());

        return validateProvider(keycloak)
                ? Optional.of(
                        ClientRegistrations.fromIssuerLocation(keycloak.getIssuer())
                                .registrationId(keycloak.getName())
                                .clientId(keycloak.getClientId())
                                .clientSecret(keycloak.getClientSecret())
                                .scope(keycloak.getScopes())
                                .userNameAttributeName(keycloak.getUseAsUsername().getName())
                                .clientName(keycloak.getClientName())
                                .redirectUri(redirectUri(keycloak.getName()))
                                .build())
                : Optional.empty();
    }

    private Optional<ClientRegistration> googleClientRegistration() {
        OAUTH2 oAuth2 = applicationProperties.getSecurity().getOauth2();

        if (isOAuth2Disabled(oAuth2) || isClientInitialised(oAuth2)) {
            return Optional.empty();
        }

        Client client = oAuth2.getClient();
        GoogleProvider googleClient = client.getGoogle();
        Provider google =
                new GoogleProvider(
                        googleClient.getClientId(),
                        googleClient.getClientSecret(),
                        googleClient.getScopes(),
                        googleClient.getUseAsUsername());

        return validateProvider(google)
                ? Optional.of(
                        ClientRegistration.withRegistrationId(google.getName())
                                .clientId(google.getClientId())
                                .clientSecret(google.getClientSecret())
                                .scope(google.getScopes())
                                .authorizationUri(google.getAuthorizationUri())
                                .tokenUri(google.getTokenUri())
                                .userInfoUri(google.getUserInfoUri())
                                .userNameAttributeName(google.getUseAsUsername().getName())
                                .clientName(google.getClientName())
                                .redirectUri(redirectUri(google.getName()))
                                .authorizationGrantType(AUTHORIZATION_CODE)
                                .build())
                : Optional.empty();
    }

    private Optional<ClientRegistration> githubClientRegistration() {
        OAUTH2 oAuth2 = applicationProperties.getSecurity().getOauth2();

        if (isOAuth2Disabled(oAuth2)) {
            log.debug("OAuth2 is disabled, skipping GitHub client registration");
            return Optional.empty();
        }

        Client client = oAuth2.getClient();
        if (client == null) {
            log.debug("OAuth2 client configuration is null, skipping GitHub");
            return Optional.empty();
        }

        GitHubProvider githubClient = client.getGithub();
        if (githubClient == null) {
            log.debug("GitHub client configuration is null");
            return Optional.empty();
        }

        Provider github =
                new GitHubProvider(
                        githubClient.getClientId(),
                        githubClient.getClientSecret(),
                        githubClient.getScopes(),
                        githubClient.getUseAsUsername());

        boolean isValid = validateProvider(github);

        return isValid
                ? Optional.of(
                        ClientRegistration.withRegistrationId(github.getName())
                                .clientId(github.getClientId())
                                .clientSecret(github.getClientSecret())
                                .scope(github.getScopes())
                                .authorizationUri(github.getAuthorizationUri())
                                .tokenUri(github.getTokenUri())
                                .userInfoUri(github.getUserInfoUri())
                                .userNameAttributeName(github.getUseAsUsername().getName())
                                .clientName(github.getClientName())
                                .redirectUri(redirectUri(github.getName()))
                                .authorizationGrantType(AUTHORIZATION_CODE)
                                .build())
                : Optional.empty();
    }

    private Optional<ClientRegistration> oidcClientRegistration() {
        OAUTH2 oauth = applicationProperties.getSecurity().getOauth2();

        if (isOAuth2Disabled(oauth) || isClientInitialised(oauth)) {
            return Optional.empty();
        }
        // Unused generic entry: its default provider 'google' would reject valid claims
        if (isStringEmpty(oauth.getIssuer())) {
            log.debug("No generic OIDC issuer configured, skipping generic provider");
            return Optional.empty();
        }

        String name = oauth.getProvider();
        String firstChar = String.valueOf(name.charAt(0));
        String clientName = name.replaceFirst(firstChar, firstChar.toUpperCase(Locale.ROOT));

        Provider oidcProvider =
                new Provider(
                        oauth.getIssuer(),
                        name,
                        clientName,
                        oauth.getClientId(),
                        oauth.getClientSecret(),
                        oauth.getScopes(),
                        UsernameAttribute.valueOf(
                                oauth.getUseAsUsername().toUpperCase(Locale.ROOT)),
                        null,
                        null,
                        null);

        boolean isValid =
                !isStringEmpty(oidcProvider.getIssuer()) || validateProvider(oidcProvider);
        if (isValid) {
            log.info(
                    "Initialised OIDC OAuth2 provider: registrationId='{}', issuer='{}', redirectUri='{}'",
                    name,
                    oauth.getIssuer(),
                    redirectUri(name));
        } else {
            log.warn("OIDC OAuth2 provider validation failed - provider will not be registered");
        }

        return isValid
                ? Optional.of(
                        ClientRegistrations.fromIssuerLocation(oauth.getIssuer())
                                .registrationId(name)
                                .clientId(oidcProvider.getClientId())
                                .clientSecret(oidcProvider.getClientSecret())
                                .scope(oidcProvider.getScopes())
                                .userNameAttributeName(oidcProvider.getUseAsUsername().getName())
                                .clientName(clientName)
                                .redirectUri(redirectUri(name))
                                .authorizationGrantType(AUTHORIZATION_CODE)
                                .build())
                : Optional.empty();
    }

    private String redirectUri(String registrationId) {
        return RedirectBaseUrl.parse(
                        applicationProperties.getSecurity().getOauth2().getRedirectBaseUrl())
                .map(base -> base + CALLBACK_PATH + registrationId)
                .orElse(REDIRECT_URI_PATH + registrationId);
    }

    private void logRedirectBaseUrl() {
        String configured = applicationProperties.getSecurity().getOauth2().getRedirectBaseUrl();
        if (isStringEmpty(configured)) {
            return;
        }
        RedirectBaseUrl.parse(configured)
                .ifPresentOrElse(
                        base -> log.info("OAuth2 callback URLs pinned to {}", base),
                        () ->
                                log.error(
                                        "Ignoring security.oauth2.redirectBaseUrl '{}': expected an"
                                                + " absolute http(s) URL such as"
                                                + " https://pdf.example.com",
                                        configured));
    }

    private boolean isOAuth2Disabled(OAUTH2 oAuth2) {
        return oAuth2 == null || !oAuth2.getEnabled();
    }

    private boolean isClientInitialised(OAUTH2 oauth2) {
        Client client = oauth2.getClient();
        return client == null;
    }

    @Bean
    JwtDecoderFactory<ClientRegistration> idTokenDecoderFactory() {
        Resource keyResource =
                applicationProperties.getSecurity().getOauth2().getIdTokenDecryptionKey();
        return new EncryptedIdTokenDecoderFactory(
                new OidcIdTokenDecoderFactory(),
                loadIdTokenDecryptionKey(keyResource),
                keyResource != null);
    }

    // A bad key must not block boot (local login still works); JWE logins then fail clearly.
    private static PrivateKey loadIdTokenDecryptionKey(Resource keyResource) {
        if (keyResource == null) {
            return null;
        }
        // A missing "path" may be pasted key material, so never echo it.
        if (!keyResource.exists()) {
            log.error(
                    "Could not load security.oauth2.idTokenDecryptionKey: not inline PEM or a"
                            + " readable file or classpath resource");
            return null;
        }
        try {
            PrivateKey key = CertificateUtils.readAnyPrivateKey(keyResource);
            log.info("Loaded OIDC ID token decryption key ({})", key.getAlgorithm());
            return key;
        } catch (Exception e) {
            log.error(
                    "Could not load security.oauth2.idTokenDecryptionKey from {}: {}",
                    keyResource.getDescription(),
                    e.getMessage());
            return null;
        }
    }

    /*
    This following function is to grant Authorities to the OAUTH2 user from the values stored in the database.
    This is required for the internal; 'hasRole()' function to give out the correct role.
     */

    @Bean
    @ConditionalOnProperty(value = "security.oauth2.enabled", havingValue = "true")
    GrantedAuthoritiesMapper userAuthoritiesMapper() {
        return (authorities) -> {
            Set<GrantedAuthority> mappedAuthorities = new HashSet<>();
            authorities.forEach(
                    authority -> {
                        // Add existing OAUTH2 Authorities
                        mappedAuthorities.add(new SimpleGrantedAuthority(authority.getAuthority()));
                        // Add Authorities from database for existing user, if user is present.
                        if (authority instanceof OAuth2UserAuthority oAuth2Auth) {
                            String useAsUsername =
                                    applicationProperties
                                            .getSecurity()
                                            .getOauth2()
                                            .getUseAsUsername();
                            Optional<User> userOpt =
                                    userService.findByUsernameIgnoreCase(
                                            (String) oAuth2Auth.getAttributes().get(useAsUsername));
                            userOpt.ifPresent(
                                    user ->
                                            mappedAuthorities.add(
                                                    new Authority(
                                                            userService
                                                                    .findRole(user)
                                                                    .getAuthority(),
                                                            user)));
                        }
                    });
            return mappedAuthorities;
        };
    }
}
