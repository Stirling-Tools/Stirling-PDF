package stirling.software.proprietary.policy.google;

import org.eclipse.microprofile.config.inject.ConfigProperty;

import jakarta.enterprise.context.ApplicationScoped;

@ApplicationScoped
public class GoogleEndpoints {

    private final String authorizeUrl;
    private final String tokenUrl;
    private final String revokeUrl;
    private final String driveUrl;
    private final String uploadUrl;

    public GoogleEndpoints(
            @ConfigProperty(
                            name = "stirling.google.authorize-url",
                            defaultValue = "https://accounts.google.com/o/oauth2/v2/auth")
                    String authorizeUrl,
            @ConfigProperty(
                            name = "stirling.google.token-url",
                            defaultValue = "https://oauth2.googleapis.com/token")
                    String tokenUrl,
            @ConfigProperty(
                            name = "stirling.google.revoke-url",
                            defaultValue = "https://oauth2.googleapis.com/revoke")
                    String revokeUrl,
            @ConfigProperty(
                            name = "stirling.google.drive-url",
                            defaultValue = "https://www.googleapis.com/drive/v3")
                    String driveUrl,
            @ConfigProperty(
                            name = "stirling.google.upload-url",
                            defaultValue = "https://www.googleapis.com/upload/drive/v3")
                    String uploadUrl) {
        this.authorizeUrl = authorizeUrl;
        this.tokenUrl = tokenUrl;
        this.revokeUrl = revokeUrl;
        this.driveUrl = stripTrailingSlash(driveUrl);
        this.uploadUrl = stripTrailingSlash(uploadUrl);
    }

    public String authorizeUrl() {
        return authorizeUrl;
    }

    public String tokenUrl() {
        return tokenUrl;
    }

    public String revokeUrl() {
        return revokeUrl;
    }

    public String driveUrl() {
        return driveUrl;
    }

    public String uploadUrl() {
        return uploadUrl;
    }

    private static String stripTrailingSlash(String url) {
        return url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
    }
}
