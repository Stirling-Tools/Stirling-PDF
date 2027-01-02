package stirling.software.SPDF.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayInputStream;
import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import stirling.software.common.model.ApplicationProperties;

class TimestampAuthorityServiceTest {

    private static TimestampAuthorityService service(String defaultUrl, List<String> custom) {
        ApplicationProperties properties = new ApplicationProperties();
        properties.getSecurity().getTimestamp().setDefaultTsaUrl(defaultUrl);
        properties.getSecurity().getTimestamp().setCustomTsaUrls(custom);
        return new TimestampAuthorityService(properties);
    }

    @Test
    @DisplayName("an allowed URL resolves to the server's own entry, not the caller's string")
    void resolvesToAllowlistEntry() {
        TimestampAuthorityService service =
                service(
                        "http://timestamp.digicert.com",
                        List.of("https://tsa.example.com/rfc3161"));

        assertThat(service.resolveUrl("HTTPS://TSA.EXAMPLE.COM/rfc3161?target=internal#x"))
                .isEqualTo("https://tsa.example.com/rfc3161");
        assertThat(service.resolveUrl(" http://timestamp.sectigo.com "))
                .isEqualTo("http://timestamp.sectigo.com");
    }

    @Test
    @DisplayName("an allowlisted URL that differs from another only by its query keeps its query")
    void keepsExactAllowlistEntry() {
        TimestampAuthorityService service =
                service(
                        "https://tsa.example.com/rfc3161?policy=qualified",
                        List.of("https://tsa.example.com/rfc3161"));

        assertThat(service.resolveUrl(null))
                .isEqualTo("https://tsa.example.com/rfc3161?policy=qualified");
        assertThat(service.resolveUrl("https://tsa.example.com/rfc3161"))
                .isEqualTo("https://tsa.example.com/rfc3161");
    }

    @Test
    @DisplayName("a blank request resolves to the configured default")
    void blankUsesDefault() {
        assertThat(service("http://timestamp.digicert.com", List.of()).resolveUrl(" "))
                .isEqualTo("http://timestamp.digicert.com");
    }

    @Test
    @DisplayName("a URL outside the allowlist is refused before any request is made")
    void refusesUnlistedUrl() {
        TimestampAuthorityService service = service("http://timestamp.digicert.com", List.of());

        assertThatThrownBy(() -> service.resolveUrl("http://169.254.169.254/latest/meta-data"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("not in the allowed list");
        assertThatThrownBy(
                        () ->
                                service.timestamp(
                                        new ByteArrayInputStream(new byte[] {1}),
                                        "http://169.254.169.254/latest/meta-data",
                                        false))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("not in the allowed list");
    }
}
