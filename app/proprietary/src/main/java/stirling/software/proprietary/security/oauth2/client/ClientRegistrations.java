package stirling.software.proprietary.security.oauth2.client;

import java.util.Collection;
import java.util.List;
import java.util.Map;

import stirling.software.proprietary.security.resource.IssuerDiscovery;

/** Spring's {@code ClientRegistrations}: a registration builder seeded from issuer discovery. */
public final class ClientRegistrations {

    private ClientRegistrations() {}

    public static ClientRegistration.Builder fromIssuerLocation(String issuer) {
        if (issuer == null || issuer.isEmpty()) {
            throw new IllegalArgumentException("issuer cannot be empty");
        }
        Map<String, Object> metadata = IssuerDiscovery.configuration(issuer);
        ClientRegistration.Builder builder =
                ClientRegistration.withRegistrationId(URIHost.of(issuer))
                        .userNameAttributeName("sub")
                        .scope(scopes(metadata))
                        .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                        .clientAuthenticationMethod(authenticationMethod(issuer, metadata))
                        .redirectUri("{baseUrl}/{action}/oauth2/code/{registrationId}")
                        .authorizationUri(string(metadata, "authorization_endpoint"))
                        .providerConfigurationMetadata(metadata)
                        .tokenUri(string(metadata, "token_endpoint"))
                        .issuerUri(issuer)
                        .clientName(issuer);
        String jwks = string(metadata, "jwks_uri");
        if (jwks != null) {
            builder.jwkSetUri(jwks);
        }
        String userInfo = string(metadata, "userinfo_endpoint");
        if (userInfo != null) {
            builder.userInfoUri(userInfo);
        }
        return builder;
    }

    private static String string(Map<String, Object> metadata, String key) {
        Object value = metadata.get(key);
        return value == null ? null : value.toString();
    }

    private static List<String> scopes(Map<String, Object> metadata) {
        if (metadata.get("scopes_supported") instanceof Collection<?> supported) {
            return supported.stream().map(Object::toString).toList();
        }
        return List.of("openid");
    }

    private static ClientAuthenticationMethod authenticationMethod(
            String issuer, Map<String, Object> metadata) {
        if (!(metadata.get("token_endpoint_auth_methods_supported")
                instanceof Collection<?> methods)) {
            return ClientAuthenticationMethod.CLIENT_SECRET_BASIC;
        }
        if (methods.contains("client_secret_basic")) {
            return ClientAuthenticationMethod.CLIENT_SECRET_BASIC;
        }
        if (methods.contains("client_secret_post")) {
            return ClientAuthenticationMethod.CLIENT_SECRET_POST;
        }
        if (methods.contains("none")) {
            return ClientAuthenticationMethod.NONE;
        }
        throw new IllegalArgumentException(
                "Only ClientAuthenticationMethod.CLIENT_SECRET_BASIC,"
                        + " ClientAuthenticationMethod.CLIENT_SECRET_POST and"
                        + " ClientAuthenticationMethod.NONE are supported. The issuer \""
                        + issuer
                        + "\" returned a configuration of "
                        + methods);
    }

    // Spring names the provisional registration after the issuer host.
    private static final class URIHost {
        static String of(String issuer) {
            String host = java.net.URI.create(issuer).getHost();
            return host == null ? issuer : host;
        }
    }
}
