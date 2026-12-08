package stirling.software.SPDF.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

class MultipartConfigurationTest {

    @Nested
    @DisplayName("resolveLimit")
    class ConfigElement {

        @Test
        @DisplayName("uses the configured upload limit when positive")
        void usesConfiguredLimit() {
            long limit = 50L * 1024 * 1024;

            assertThat(MultipartConfiguration.resolveLimit(Map.of(), "50MB")).isEqualTo(limit);
        }

        @Test
        @DisplayName("falls back to 2000MB default when no limit configured")
        void usesDefaultWhenZero() {
            long expectedDefault = 2000L * 1024 * 1024;

            assertThat(MultipartConfiguration.resolveLimit(Map.of(), null))
                    .isEqualTo(expectedDefault);
        }

        @Test
        @DisplayName("SPRING_SERVLET_MULTIPART_MAX_FILE_SIZE wins over the setting")
        void springEnvWins() {
            Map<String, String> env = Map.of("SPRING_SERVLET_MULTIPART_MAX_FILE_SIZE", "10MB");

            assertThat(MultipartConfiguration.resolveLimit(env, "50MB"))
                    .isEqualTo(10L * 1024 * 1024);
        }
    }
}
