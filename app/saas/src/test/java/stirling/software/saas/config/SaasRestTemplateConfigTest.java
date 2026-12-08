package stirling.software.saas.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.http.HttpClient;
import java.time.Duration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import stirling.software.saas.test.ReflectionTestUtils;

/**
 * Unit tests for {@link SaasHttpClient}, the successor of {@code SaasRestTemplateConfig}: the
 * Supabase Edge Function client relies on its bounded connect (10s) and read (30s) timeouts.
 */
class SaasRestTemplateConfigTest {

    @Test
    @DisplayName("returns a client backed by a JDK HttpClient")
    void returnsClient() {
        SaasHttpClient client = new SaasHttpClient();

        assertThat(client).isNotNull();
        assertThat(ReflectionTestUtils.getField(client, "client")).isInstanceOf(HttpClient.class);
    }

    @Test
    @DisplayName("configures the connect and read timeouts")
    void configuresTimeouts() {
        HttpClient http = (HttpClient) ReflectionTestUtils.getField(new SaasHttpClient(), "client");
        assertThat(http.connectTimeout()).contains(Duration.ofSeconds(10));
        assertThat(SaasHttpClient.CONNECT_TIMEOUT).isEqualTo(Duration.ofSeconds(10));
        assertThat(SaasHttpClient.READ_TIMEOUT).isEqualTo(Duration.ofSeconds(30));
    }

    @Test
    @DisplayName("each construction builds a fresh instance")
    void buildsFreshInstance() {
        assertThat(new SaasHttpClient()).isNotSameAs(new SaasHttpClient());
    }
}
