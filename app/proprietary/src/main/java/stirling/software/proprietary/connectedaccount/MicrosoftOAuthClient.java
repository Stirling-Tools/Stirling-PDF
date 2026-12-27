package stirling.software.proprietary.connectedaccount;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

import lombok.RequiredArgsConstructor;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.policy.microsoft.GraphEndpoints;

import tools.jackson.databind.JsonNode;

@Component
@RequiredArgsConstructor
public class MicrosoftOAuthClient implements CloudOAuthClient {

    static final String DEFAULT_SCOPES = "offline_access User.Read Files.ReadWrite.All";

    public static final String BROWSER_SCOPE = "Files.Read.All";

    private static final String SIGN_IN_SCOPES =
            "openid profile email " + DEFAULT_SCOPES + " " + BROWSER_SCOPE;

    public static final String RIGHTS_MANAGEMENT_CONSENT_SCOPES =
            "https://aadrm.com/user_impersonation"
                    + " https://syncservice.o365syncservice.com/UnifiedPolicy.User.Read";

    private final ApplicationProperties applicationProperties;
    private final GraphEndpoints endpoints;

    @Override
    public CloudProvider provider() {
        return CloudProvider.MICROSOFT;
    }

    @Override
    public boolean available() {
        return app().accountConnectionsReady();
    }

    @Override
    public String authorizationUrl(String state, String codeChallenge, String redirectUri) {
        Map<String, String> query = new LinkedHashMap<>();
        query.put("client_id", app().getClientId());
        query.put("response_type", "code");
        query.put("response_mode", "query");
        query.put("redirect_uri", redirectUri);
        query.put("scope", authorizeScopes());
        query.put("state", state);
        query.put("code_challenge", codeChallenge);
        query.put("code_challenge_method", "S256");
        query.put("prompt", "select_account");
        return endpoints.authorizeUrl(tenant()) + "?" + OAuthHttp.form(query);
    }

    @Override
    public OAuthTokens exchangeCode(String code, String codeVerifier, String redirectUri)
            throws IOException {
        Map<String, String> form =
                OAuthHttp.authorizationCodeGrant(
                        app().getClientId(),
                        app().getClientSecret(),
                        code,
                        codeVerifier,
                        redirectUri);
        form.put("scope", SIGN_IN_SCOPES);
        JsonNode body = OAuthHttp.postTokenRequest(endpoints.tokenUrl(tenant()), form);
        JsonNode claims = OAuthHttp.idTokenClaims(OAuthHttp.text(body, "id_token"));
        String objectId = OAuthHttp.text(claims, "oid");
        if (objectId == null) {
            objectId = OAuthHttp.text(claims, "sub");
        }
        if (objectId == null) {
            throw new IOException("Microsoft returned no account identity");
        }
        String email = OAuthHttp.text(claims, "preferred_username");
        if (email == null) {
            email = OAuthHttp.text(claims, "email");
        }
        return OAuthHttp.tokens(
                body,
                new OAuthTokens.AccountIdentity(
                        objectId,
                        OAuthHttp.text(claims, "tid"),
                        email,
                        OAuthHttp.text(claims, "name")));
    }

    @Override
    public OAuthTokens refresh(String refreshToken, List<String> scopes) throws IOException {
        Map<String, String> form =
                OAuthHttp.refreshGrant(app().getClientId(), app().getClientSecret(), refreshToken);
        form.put(
                "scope",
                scopes == null || scopes.isEmpty()
                        ? DEFAULT_SCOPES
                        : "offline_access " + String.join(" ", scopes));
        return OAuthHttp.tokens(
                OAuthHttp.postTokenRequest(
                        endpoints.tokenUrl(tenant()), form, app().rightsManagementEnabled()),
                null);
    }

    @Override
    public void revoke(String refreshToken) {}

    String authorizeScopes() {
        return app().rightsManagementEnabled()
                ? SIGN_IN_SCOPES + " " + RIGHTS_MANAGEMENT_CONSENT_SCOPES
                : SIGN_IN_SCOPES;
    }

    private String tenant() {
        String tenant = app().getTenant();
        return tenant == null || tenant.isBlank() ? "common" : tenant.trim();
    }

    private ApplicationProperties.Premium.ProFeatures.Microsoft app() {
        return applicationProperties.getPremium().getProFeatures().getMicrosoft();
    }
}
