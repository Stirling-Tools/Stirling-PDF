package stirling.software.proprietary.policy.microsoft;

import java.net.URI;

import org.eclipse.microprofile.config.inject.ConfigProperty;

import jakarta.enterprise.context.ApplicationScoped;

@ApplicationScoped
public class GraphEndpoints {

    public static final String DEFAULT_GRAPH_URL = "https://graph.microsoft.com/v1.0";
    public static final String DEFAULT_LOGIN_URL = "https://login.microsoftonline.com";

    private final String graphUrl;
    private final String loginUrl;

    public GraphEndpoints(
            @ConfigProperty(
                            name = "stirling.microsoft.graph-url",
                            defaultValue = "\" + DEFAULT_GRAPH_URL + \"")
                    String graphUrl,
            @ConfigProperty(
                            name = "stirling.microsoft.login-url",
                            defaultValue = "\" + DEFAULT_LOGIN_URL + \"")
                    String loginUrl) {
        this.graphUrl = stripTrailingSlash(graphUrl);
        this.loginUrl = stripTrailingSlash(loginUrl);
    }

    public String graphUrl() {
        return graphUrl;
    }

    public String tokenUrl(String tenantId) {
        return loginUrl + "/" + tenantId + "/oauth2/v2.0/token";
    }

    public String authorizeUrl(String tenant) {
        return loginUrl + "/" + tenant + "/oauth2/v2.0/authorize";
    }

    public String graphScope() {
        URI uri = URI.create(graphUrl);
        return uri.getScheme() + "://" + uri.getAuthority() + "/.default";
    }

    private static String stripTrailingSlash(String url) {
        return url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
    }
}
