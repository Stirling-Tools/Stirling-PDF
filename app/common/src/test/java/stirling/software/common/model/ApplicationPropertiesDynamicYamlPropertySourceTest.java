package stirling.software.common.model;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import org.eclipse.microprofile.config.spi.ConfigSource;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;
import org.mockito.Mockito;

import stirling.software.common.configuration.InstallationPathConfig;
import stirling.software.common.configuration.SettingsConfigSourceProvider;

class ApplicationPropertiesDynamicYamlPropertySourceTest {

    @Test
    void loads_yaml_into_environment() throws Exception {
        String yaml =
                """
                \
                ui:
                  appName: "My App"
                system:
                  enableAnalytics: true
                """;
        Path tmp = Files.createTempFile("spdf-settings-", ".yml");
        Files.writeString(tmp, yaml);

        try (MockedStatic<InstallationPathConfig> mocked =
                Mockito.mockStatic(InstallationPathConfig.class)) {
            mocked.when(InstallationPathConfig::getSettingsPath).thenReturn(tmp.toString());
            mocked.when(InstallationPathConfig::getCustomSettingsPath)
                    .thenReturn(tmp.resolveSibling("missing-custom.yml").toString());

            // settings.yml is now a MicroProfile config source instead of a Spring property source
            ConfigSource env = settingsSources().get(0);

            assertEquals("My App", env.getValue("ui.appName"));
            assertEquals("true", env.getValue("system.enableAnalytics"));
        } finally {
            Files.deleteIfExists(tmp);
        }
    }

    @Test
    void empty_source_when_settings_file_missing() {
        // A missing file now yields an empty source (logged) rather than an IOException
        String missing = "/path/does/not/exist/spdf.yml";
        try (MockedStatic<InstallationPathConfig> mocked =
                Mockito.mockStatic(InstallationPathConfig.class)) {
            mocked.when(InstallationPathConfig::getSettingsPath).thenReturn(missing);
            mocked.when(InstallationPathConfig::getCustomSettingsPath).thenReturn(missing);

            ConfigSource env = settingsSources().get(0);

            assertTrue(env.getPropertyNames().isEmpty());
        }
    }

    private static List<ConfigSource> settingsSources() {
        List<ConfigSource> sources = new ArrayList<>();
        new SettingsConfigSourceProvider().getConfigSources(null).forEach(sources::add);
        return sources;
    }
}
