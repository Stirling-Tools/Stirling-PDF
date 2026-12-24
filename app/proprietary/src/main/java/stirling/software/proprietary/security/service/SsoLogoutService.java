package stirling.software.proprietary.security.service;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.saml2.provider.service.authentication.Saml2Authentication;
import org.springframework.security.saml2.provider.service.authentication.logout.Saml2LogoutRequest;
import org.springframework.security.saml2.provider.service.registration.Saml2MessageBinding;
import org.springframework.security.saml2.provider.service.web.authentication.logout.Saml2LogoutRequestResolver;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.util.UriComponentsBuilder;

import jakarta.servlet.http.HttpServletRequest;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.util.UrlUtils;
import stirling.software.proprietary.security.saml2.CustomSaml2AuthenticatedPrincipal;
import stirling.software.proprietary.security.saml2.SamlLogoutRequestStore;
import stirling.software.proprietary.security.util.RedirectBaseUrl;

// Builds the IdP logout URL (SAML single logout / OIDC RP-initiated logout) from what was
// captured at login, so signing out of Stirling also ends the IdP session.
@Slf4j
@Service
public class SsoLogoutService {

    /** JWT claim holding what IdP logout needs; set at SSO login, kept on refresh. */
    public static final String SLO_CLAIM = "slo";

    public static final String LOGOUT_LANDING_PATH = "/login?logout=true";
    public static final String SAML_LOGOUT_SEND_PATH = "/saml2/logout/send";

    private static final String TYPE_SAML2 = "saml2";
    private static final String TYPE_OIDC = "oidc";
    static final int MAX_ID_TOKEN_HINT = 4096;

    private final ApplicationProperties applicationProperties;
    private final ObjectProvider<Saml2LogoutRequestResolver> samlResolver;
    private final ObjectProvider<SamlLogoutRequestStore> samlStore;
    private final ObjectProvider<ClientRegistrationRepository> clientRegistrations;

    public SsoLogoutService(
            ApplicationProperties applicationProperties,
            ObjectProvider<Saml2LogoutRequestResolver> samlResolver,
            ObjectProvider<SamlLogoutRequestStore> samlStore,
            ObjectProvider<ClientRegistrationRepository> clientRegistrations) {
        this.applicationProperties = applicationProperties;
        this.samlResolver = samlResolver;
        this.samlStore = samlStore;
        this.clientRegistrations = clientRegistrations;
    }

    public static Map<String, Object> samlClaim(CustomSaml2AuthenticatedPrincipal principal) {
        Map<String, Object> claim = new HashMap<>();
        claim.put("type", TYPE_SAML2);
        claim.put("username", principal.name());
        claim.put("nameId", principal.nameId());
        claim.put("subjectNameId", principal.subjectNameId());
        claim.put("subjectNameIdFormat", principal.subjectNameIdFormat());
        claim.put(
                "sessionIndexes",
                principal.sessionIndexes() == null ? List.of() : principal.sessionIndexes());
        return claim;
    }

    public static Map<String, Object> oidcClaim(String registrationId, String idToken) {
        Map<String, Object> claim = new HashMap<>();
        claim.put("type", TYPE_OIDC);
        claim.put("registrationId", registrationId);
        // Large ID tokens would bloat every request header; logout works without the hint
        claim.put(
                "idToken",
                idToken != null && idToken.length() <= MAX_ID_TOKEN_HINT ? idToken : null);
        return claim;
    }

    /** Where to send the browser to end the IdP session, or empty when the IdP offers none. */
    public Optional<String> idpLogoutUrl(HttpServletRequest request, Object sloClaim) {
        if (!(sloClaim instanceof Map<?, ?> claim)) {
            return Optional.empty();
        }
        try {
            return switch (String.valueOf(claim.get("type"))) {
                case TYPE_SAML2 -> samlLogoutUrl(request, claim);
                case TYPE_OIDC -> oidcLogoutUrl(request, claim);
                default -> Optional.empty();
            };
        } catch (Exception | LinkageError e) {
            // LinkageError too: a broken SAML/OIDC classpath must not turn logout into a 500
            log.error("Could not build the identity provider logout URL", e);
            return Optional.empty();
        }
    }

    /** Where the user lands once logout is complete. */
    public String landingUrl(HttpServletRequest request, String redirectBaseUrl) {
        return RedirectBaseUrl.landingBase(
                                redirectBaseUrl, applicationProperties.getSystem().getFrontendUrl())
                        .orElseGet(() -> UrlUtils.getOrigin(request))
                + LOGOUT_LANDING_PATH;
    }

    public String samlLandingUrl(HttpServletRequest request) {
        return landingUrl(
                request, applicationProperties.getSecurity().getSaml2().getRedirectBaseUrl());
    }

    private Optional<String> samlLogoutUrl(HttpServletRequest request, Map<?, ?> claim) {
        Saml2LogoutRequestResolver resolver = samlResolver.getIfAvailable();
        SamlLogoutRequestStore store = samlStore.getIfAvailable();
        if (resolver == null || store == null) {
            return Optional.empty();
        }
        List<String> sessionIndexes = new ArrayList<>();
        if (claim.get("sessionIndexes") instanceof List<?> indexes) {
            // An AuthnStatement without a SessionIndex must not become the string "null"
            indexes.stream()
                    .filter(Objects::nonNull)
                    .map(String::valueOf)
                    .forEach(sessionIndexes::add);
        }
        CustomSaml2AuthenticatedPrincipal principal =
                new CustomSaml2AuthenticatedPrincipal(
                        string(claim, "username"),
                        Map.of(),
                        string(claim, "nameId"),
                        sessionIndexes,
                        null,
                        string(claim, "subjectNameId"),
                        string(claim, "subjectNameIdFormat"));
        Saml2LogoutRequest logoutRequest =
                resolver.resolve(request, new Saml2Authentication(principal, "-", List.of()));
        if (logoutRequest == null) {
            return Optional.empty();
        }
        store.saveLogoutRequest(logoutRequest, request, null);
        if (logoutRequest.getBinding() == Saml2MessageBinding.REDIRECT) {
            return Optional.of(
                    logoutRequest.getLocation() + "?" + logoutRequest.getParametersQuery());
        }
        // POST binding needs an auto-submitting form, which the backend serves
        String backend =
                RedirectBaseUrl.overrideOr(
                                applicationProperties.getSecurity().getSaml2().getRedirectBaseUrl(),
                                applicationProperties.getSystem().getBackendUrl())
                        .orElseGet(() -> UrlUtils.getOrigin(request));
        return Optional.of(
                backend
                        + SAML_LOGOUT_SEND_PATH
                        + "?RelayState="
                        + URLEncoder.encode(logoutRequest.getRelayState(), StandardCharsets.UTF_8));
    }

    private Optional<String> oidcLogoutUrl(HttpServletRequest request, Map<?, ?> claim) {
        ClientRegistrationRepository repository = clientRegistrations.getIfAvailable();
        String registrationId = string(claim, "registrationId");
        if (repository == null || registrationId == null) {
            return Optional.empty();
        }
        ClientRegistration registration = repository.findByRegistrationId(registrationId);
        if (registration == null) {
            return Optional.empty();
        }
        Object endSession =
                registration
                        .getProviderDetails()
                        .getConfigurationMetadata()
                        .get("end_session_endpoint");
        if (endSession == null || !StringUtils.hasText(endSession.toString())) {
            // e.g. GitHub and Google publish no logout endpoint
            return Optional.empty();
        }
        UriComponentsBuilder uri =
                UriComponentsBuilder.fromUriString(endSession.toString())
                        .queryParam("client_id", registration.getClientId())
                        .queryParam(
                                "post_logout_redirect_uri",
                                landingUrl(
                                        request,
                                        applicationProperties
                                                .getSecurity()
                                                .getOauth2()
                                                .getRedirectBaseUrl()));
        String idToken = string(claim, "idToken");
        if (idToken != null) {
            uri.queryParam("id_token_hint", idToken);
        }
        return Optional.of(uri.encode().build().toUriString());
    }

    private static String string(Map<?, ?> claim, String key) {
        Object value = claim.get(key);
        return value == null ? null : value.toString();
    }
}
