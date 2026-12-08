package stirling.software.saas.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.HashMap;
import java.util.Map;

import org.eclipse.microprofile.config.spi.ConfigSource;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import io.smallrye.config.ConfigSourceContext;
import io.smallrye.config.ConfigValue;

import stirling.software.proprietary.data.support.DatabaseConfigSource;

/**
 * The SaaS datasource wiring formerly built by {@code SaasDataSourceConfig} (Hikari) now lives in
 * {@link DatabaseConfigSource}'s saas branch, which maps the same keys onto the Agroal pool.
 */
class SaasDataSourceConfigTest {

    private static final String DS = "quarkus.datasource.\"postgresql\".";

    private final Map<String, String> config = new HashMap<>();

    private void wireDefaults() {
        config.put("stirling.flavor", "saas");
        config.put("spring.datasource.username", "postgres");
        config.put("spring.datasource.password", "secret");
        config.put("spring.datasource.hikari.maximum-pool-size", "20");
        config.put("spring.datasource.hikari.minimum-idle", "5");
        config.put("spring.datasource.hikari.idle-timeout", "600000");
        config.put("spring.datasource.hikari.max-lifetime", "1800000");
        config.put("spring.datasource.hikari.keepalive-time", "300000");
        config.put(
                "spring.datasource.hikari.data-source-properties.ApplicationName",
                "StirlingPDF-SaaS");
        config.put(
                "spring.datasource.hikari.connection-init-sql",
                "SET search_path TO stirling_pdf, auth, public");
    }

    private ConfigSource build() {
        ConfigSourceContext context = mock(ConfigSourceContext.class);
        when(context.getValue(anyString()))
                .thenAnswer(
                        inv -> {
                            String key = inv.getArgument(0);
                            return ConfigValue.builder()
                                    .withName(key)
                                    .withValue(config.get(key))
                                    .withConfigSourceOrdinal(1000)
                                    .build();
                        });
        return new DatabaseConfigSource().getConfigSources(context).iterator().next();
    }

    @Nested
    @DisplayName("saas datasource - missing url guard")
    class MissingUrl {

        @Test
        @DisplayName("leaves the jdbc url unset when url is null, so boot fails asking for one")
        void nullUrl_unset() {
            wireDefaults();

            ConfigSource source = build();

            assertThat(source.getValue(DS + "jdbc.url")).isNull();
            assertThat(source.getValue("stirling.persistence-unit")).isEqualTo("postgresql");
        }

        @Test
        @DisplayName("leaves the jdbc url unset when url is blank")
        void blankUrl_unset() {
            wireDefaults();
            config.put("spring.datasource.url", "   ");

            assertThat(build().getValue(DS + "jdbc.url")).isNull();
        }
    }

    @Nested
    @DisplayName("saas datasource - successful wiring")
    class SuccessfulWiring {

        @Test
        @DisplayName("builds the pool with the configured properties")
        void buildsPool() {
            wireDefaults();
            config.put("spring.datasource.url", "jdbc:postgresql://localhost:5432/stirling");

            ConfigSource source = build();

            assertThat(source.getValue(DS + "username")).isEqualTo("postgres");
            assertThat(source.getValue(DS + "password")).isEqualTo("secret");
            assertThat(source.getValue(DS + "jdbc.max-size")).isEqualTo("20");
            assertThat(source.getValue(DS + "jdbc.min-size")).isEqualTo("5");
            assertThat(source.getValue(DS + "jdbc.idle-removal-interval")).isEqualTo("PT600.0S");
            assertThat(source.getValue(DS + "jdbc.max-lifetime")).isEqualTo("PT1800.0S");
            assertThat(source.getValue(DS + "jdbc.background-validation-interval"))
                    .isEqualTo("PT300.0S");
            assertThat(source.getValue(DS + "active")).isEqualTo("true");
            assertThat(source.getValue(DS + "jdbc.new-connection-sql"))
                    .isEqualTo("SET search_path TO stirling_pdf, auth, public");
        }

        @Test
        @DisplayName("appends ApplicationName to a url that has no query string")
        void appendsApplicationName_noQuery() {
            wireDefaults();
            config.put("spring.datasource.url", "jdbc:postgresql://localhost:5432/stirling");

            assertThat(build().getValue(DS + "jdbc.url"))
                    .contains("?ApplicationName=StirlingPDF-SaaS");
        }

        @Test
        @DisplayName("appends ApplicationName with '&' when url already has a query string")
        void appendsApplicationName_existingQuery() {
            wireDefaults();
            config.put(
                    "spring.datasource.url",
                    "jdbc:postgresql://localhost:5432/stirling?sslmode=require");

            assertThat(build().getValue(DS + "jdbc.url"))
                    .contains("&ApplicationName=StirlingPDF-SaaS");
        }

        @Test
        @DisplayName("does not duplicate ApplicationName when already present (case-insensitive)")
        void doesNotDuplicateApplicationName() {
            wireDefaults();
            config.put(
                    "spring.datasource.url",
                    "jdbc:postgresql://localhost:5432/stirling?applicationname=Existing");

            assertThat(build().getValue(DS + "jdbc.url"))
                    .isEqualTo(
                            "jdbc:postgresql://localhost:5432/stirling?applicationname=Existing");
        }

        @Test
        @DisplayName("skips connection-init-sql when blank")
        void blankConnectionInitSql_notSet() {
            wireDefaults();
            config.put("spring.datasource.url", "jdbc:postgresql://localhost:5432/stirling");
            config.put("spring.datasource.hikari.connection-init-sql", "   ");

            assertThat(build().getValue(DS + "jdbc.new-connection-sql")).isNull();
        }

        @Test
        @DisplayName("uses the default connection-init-sql when unset")
        void nullConnectionInitSql_default() {
            wireDefaults();
            config.put("spring.datasource.url", "jdbc:postgresql://localhost:5432/stirling");
            config.remove("spring.datasource.hikari.connection-init-sql");

            assertThat(build().getValue(DS + "jdbc.new-connection-sql"))
                    .isEqualTo("SET search_path TO stirling_pdf, auth, public");
        }
    }
}
