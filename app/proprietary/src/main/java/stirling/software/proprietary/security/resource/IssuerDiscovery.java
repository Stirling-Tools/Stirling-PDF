package stirling.software.proprietary.security.resource;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Map;

import tools.jackson.databind.json.JsonMapper;

/**
 * Spring's issuer discovery: OIDC config at the issuer then path-inserted, then RFC 8414; the
 * document's issuer must equal the configured one.
 */
public final class IssuerDiscovery {

    private static final HttpClient CLIENT =
            HttpClient.newBuilder()
                    .connectTimeout(Duration.ofSeconds(30))
                    .followRedirects(HttpClient.Redirect.NORMAL)
                    .build();
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private IssuerDiscovery() {}

    public static Map<String, Object> configuration(String issuer) {
        URI uri = URI.create(issuer);
        String path = uri.getPath() == null ? "" : uri.getPath();
        String base = issuer.replaceAll("/+$", "");
        String origin = uri.getScheme() + "://" + uri.getRawAuthority();
        List<String> candidates =
                List.of(
                        base + "/.well-known/openid-configuration",
                        origin + "/.well-known/openid-configuration" + path.replaceAll("/+$", ""),
                        origin
                                + "/.well-known/oauth-authorization-server"
                                + path.replaceAll("/+$", ""));
        for (String candidate : candidates) {
            try {
                HttpResponse<String> response =
                        CLIENT.send(
                                HttpRequest.newBuilder(URI.create(candidate))
                                        .timeout(Duration.ofSeconds(30))
                                        .header("Accept", "application/json")
                                        .GET()
                                        .build(),
                                HttpResponse.BodyHandlers.ofString());
                if (response.statusCode() / 100 != 2) {
                    continue;
                }
                @SuppressWarnings("unchecked")
                Map<String, Object> config = JSON.readValue(response.body(), Map.class);
                Object metadataIssuer = config.get("issuer");
                if (!issuer.equals(metadataIssuer)) {
                    throw new IllegalStateException(
                            "The Issuer \""
                                    + metadataIssuer
                                    + "\" provided in the configuration metadata did not match the"
                                    + " requested issuer \""
                                    + issuer
                                    + "\"");
                }
                return config;
            } catch (IOException e) {
                // try the next well-known location
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("Interrupted resolving issuer " + issuer, e);
            }
        }
        throw new IllegalArgumentException(
                "Unable to resolve the Configuration with the provided Issuer of \""
                        + issuer
                        + "\"");
    }

    public static String jwksUri(String issuer) {
        Object jwks = configuration(issuer).get("jwks_uri");
        if (jwks == null) {
            throw new IllegalArgumentException(
                    "The public JWK set URI must not be null for issuer " + issuer);
        }
        return jwks.toString();
    }
}
