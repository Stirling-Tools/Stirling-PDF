package stirling.software.proprietary.security.oauth2.client;

import java.util.Collection;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.Authentication;
import stirling.software.common.security.GrantedAuthoritiesMapper;
import stirling.software.common.security.GrantedAuthority;
import stirling.software.common.security.Jwt;
import stirling.software.common.security.JwtException;
import stirling.software.common.security.OAuth2AuthenticationException;
import stirling.software.common.security.OAuth2AuthenticationToken;
import stirling.software.common.security.OAuth2Error;
import stirling.software.common.security.OAuth2User;
import stirling.software.common.security.WebAuthenticationDetailsSource;
import stirling.software.common.security.oauth2.DelegatingOAuth2TokenValidator;
import stirling.software.common.security.oauth2.JwtValidators;
import stirling.software.common.security.oauth2.SignatureAlgorithm;
import stirling.software.common.security.web.AbstractAuthenticationProcessingFilter;
import stirling.software.common.security.web.RequestMatcher;
import stirling.software.proprietary.security.resource.NimbusJwtDecoder;

/**
 * Spring's {@code OAuth2LoginAuthenticationFilter} with its OIDC and plain OAuth 2.0 providers:
 * callback checks, code exchange, ID token validation and user loading.
 */
public class OAuth2LoginAuthenticationFilter extends AbstractAuthenticationProcessingFilter {

    public static final String DEFAULT_FILTER_PROCESSES_URI = "/login/oauth2/code/*";

    private final ClientRegistrationRepository registrations;
    private final HttpSessionOAuth2AuthorizationRequestRepository requestRepository;
    private final OAuth2UserService<OidcUserRequest, OidcUser> oidcUserService;
    private final OAuth2UserService<OAuth2UserRequest, OAuth2User> oauth2UserService =
            new DefaultOAuth2UserService();
    private final GrantedAuthoritiesMapper authoritiesMapper;
    private final AuthorizationCodeTokenResponseClient tokenClient =
            new AuthorizationCodeTokenResponseClient();
    private final WebAuthenticationDetailsSource detailsSource =
            new WebAuthenticationDetailsSource();
    private final Map<String, NimbusJwtDecoder> idTokenDecoders = new ConcurrentHashMap<>();

    public OAuth2LoginAuthenticationFilter(
            ClientRegistrationRepository registrations,
            HttpSessionOAuth2AuthorizationRequestRepository requestRepository,
            OAuth2UserService<OidcUserRequest, OidcUser> oidcUserService,
            GrantedAuthoritiesMapper authoritiesMapper) {
        super(RequestMatcher.paths(DEFAULT_FILTER_PROCESSES_URI));
        this.registrations = registrations;
        this.requestRepository = requestRepository;
        this.oidcUserService = oidcUserService;
        this.authoritiesMapper = authoritiesMapper == null ? a -> a : authoritiesMapper;
    }

    @Override
    public Authentication attemptAuthentication(
            HttpServletRequest request, HttpServletResponse response) {
        String code = request.getParameter("code");
        String state = request.getParameter("state");
        String errorCode = request.getParameter("error");
        boolean success = hasText(code) && hasText(state);
        boolean failure = hasText(errorCode) && hasText(state);
        if (!success && !failure) {
            throw oauth2Error(new OAuth2Error("invalid_request"));
        }
        OAuth2AuthorizationRequest authorizationRequest =
                requestRepository.removeAuthorizationRequest(request, response);
        if (authorizationRequest == null) {
            throw oauth2Error(new OAuth2Error("authorization_request_not_found"));
        }
        String registrationId =
                authorizationRequest.getAttribute(
                        DefaultOAuth2AuthorizationRequestResolver.REGISTRATION_ID);
        ClientRegistration registration = registrations.findByRegistrationId(registrationId);
        if (registration == null) {
            throw oauth2Error(
                    new OAuth2Error(
                            "client_registration_not_found",
                            "Client Registration not found with Id: " + registrationId,
                            null));
        }
        if (failure) {
            throw oauth2Error(
                    new OAuth2Error(
                            errorCode,
                            request.getParameter("error_description"),
                            request.getParameter("error_uri")));
        }
        if (!state.equals(authorizationRequest.getState())) {
            throw oauth2Error(new OAuth2Error("invalid_state_parameter"));
        }
        AuthorizationCodeTokenResponseClient.TokenResponse tokens =
                tokenClient.getTokenResponse(registration, authorizationRequest, code);
        OAuth2User user =
                authorizationRequest.getScopes().contains("openid")
                        ? loadOidcUser(registration, authorizationRequest, tokens)
                        : oauth2UserService.loadUser(
                                new OAuth2UserRequest(
                                        registration,
                                        tokens.accessToken(),
                                        tokens.additionalParameters()));
        Collection<? extends GrantedAuthority> authorities =
                authoritiesMapper.mapAuthorities(user.getAuthorities());
        OAuth2AuthenticationToken result =
                new OAuth2AuthenticationToken(user, authorities, registrationId);
        result.setDetails(detailsSource.buildDetails(request));
        return result;
    }

    private OidcUser loadOidcUser(
            ClientRegistration registration,
            OAuth2AuthorizationRequest authorizationRequest,
            AuthorizationCodeTokenResponseClient.TokenResponse tokens) {
        Object rawIdToken = tokens.additionalParameters().get("id_token");
        if (rawIdToken == null) {
            throw oauth2Error(
                    new OAuth2Error(
                            "invalid_id_token",
                            "Missing (required) ID Token in Token Response for Client Registration: "
                                    + registration.getRegistrationId(),
                            null));
        }
        Jwt jwt;
        try {
            jwt = decoder(registration).decode(rawIdToken.toString());
        } catch (JwtException e) {
            OAuth2Error error = new OAuth2Error("invalid_id_token", e.getMessage(), null);
            throw new OAuth2AuthenticationException(error, error.toString(), e);
        }
        OidcIdToken idToken =
                new OidcIdToken(
                        jwt.getTokenValue(),
                        jwt.getIssuedAt(),
                        jwt.getExpiresAt(),
                        jwt.getClaims());
        String nonce =
                authorizationRequest.getAttribute(DefaultOAuth2AuthorizationRequestResolver.NONCE);
        if (nonce != null) {
            String expected = DefaultOAuth2AuthorizationRequestResolver.sha256(nonce);
            if (idToken.getNonce() == null || !expected.equals(idToken.getNonce())) {
                throw oauth2Error(new OAuth2Error("invalid_nonce"));
            }
        }
        return oidcUserService.loadUser(
                new OidcUserRequest(
                        registration,
                        tokens.accessToken(),
                        idToken,
                        tokens.additionalParameters()));
    }

    // Spring's OidcIdTokenDecoderFactory: RS256 over the JWK set, timestamp + OIDC validators.
    private NimbusJwtDecoder decoder(ClientRegistration registration) {
        return idTokenDecoders.computeIfAbsent(
                registration.getRegistrationId(),
                id -> {
                    String jwks = registration.getProviderDetails().getJwkSetUri();
                    if (!hasText(jwks)) {
                        throw oauth2Error(
                                new OAuth2Error(
                                        "missing_signature_verifier",
                                        "Failed to find a Signature Verifier for Client Registration:"
                                                + " '"
                                                + id
                                                + "'. Check to ensure you have configured the JwkSet"
                                                + " URI.",
                                        null));
                    }
                    NimbusJwtDecoder decoder =
                            NimbusJwtDecoder.withJwkSetUri(jwks)
                                    .jwsAlgorithm(SignatureAlgorithm.RS256)
                                    .build();
                    decoder.setJwtValidator(
                            new DelegatingOAuth2TokenValidator<>(
                                    JwtValidators.timestampValidator(),
                                    new OidcIdTokenValidator(registration)));
                    return decoder;
                });
    }

    private static OAuth2AuthenticationException oauth2Error(OAuth2Error error) {
        return new OAuth2AuthenticationException(error, error.toString());
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
