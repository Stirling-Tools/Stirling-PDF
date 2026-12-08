package stirling.software.saas.config;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.Map;

import org.junit.jupiter.api.Test;

import io.smallrye.config.PropertiesConfigSource;
import io.smallrye.config.SmallRyeConfig;
import io.smallrye.config.SmallRyeConfigBuilder;

import stirling.software.common.configuration.ProfilePropertiesConfigSourceFactory;

/**
 * SaaS MCP pins must beat the generated settings.yml, while deploy settings still win. The pins
 * now come from {@link ProfilePropertiesConfigSourceFactory} (was SaasMcpPinsPostProcessor).
 */
class SaasMcpPinsPostProcessorTest {

    // SettingsConfigSourceProvider's ordinal for settings.yml
    private static final int SETTINGS_ORDINAL = 275;

    @Test
    void saasPinsBeatTheGeneratedSettingsFile() {
        SmallRyeConfig config = boot();
        assertEquals(
                "https://abc.supabase.co/auth/v1",
                config.getValue("mcp.auth.issuerUri", String.class));
        assertEquals("authenticated", config.getValue("mcp.auth.acceptedAudiences", String.class));
        assertEquals("email", config.getValue("mcp.auth.usernameClaim", String.class));
        assertEquals("false", config.getValue("mcp.scopesEnabled", String.class));
    }

    @Test
    void systemPropertiesStillOverrideThePins() {
        System.setProperty("mcp.auth.usernameClaim", "preferred_username");
        try {
            assertEquals(
                    "preferred_username",
                    boot().getValue("mcp.auth.usernameClaim", String.class));
        } finally {
            System.clearProperty("mcp.auth.usernameClaim");
        }
    }

    private SmallRyeConfig boot() {
        // The generated settings.yml, flattened as SettingsConfigSourceProvider loads it
        Map<String, String> settings =
                Map.of(
                        "mcp.scopesEnabled", "true",
                        "mcp.auth.issuerUri", "",
                        "mcp.auth.usernameClaim", "sub");
        return new SmallRyeConfigBuilder()
                .addDefaultInterceptors()
                .addSystemSources()
                .withSources(
                        new PropertiesConfigSource(
                                Map.of("stirling.flavor", "saas", "SAAS_DB_PROJECT_REF", "abc"),
                                "defaults",
                                100))
                .withSources(new PropertiesConfigSource(settings, "settings.yml", SETTINGS_ORDINAL))
                .withSources(new ProfilePropertiesConfigSourceFactory())
                .build();
    }
}
