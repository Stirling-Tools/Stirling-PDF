package stirling.software.SPDF;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import stirling.software.common.configuration.AppConfig;
import stirling.software.common.configuration.Environment;
import stirling.software.common.model.ApplicationProperties;

/**
 * Remaining static-helper and lifecycle coverage for {@link SPDFApplication} that the existing
 * {@code SPDFApplicationMoreTest} does not reach: command-line properties, the setServerPortStatic
 * auto/explicit branches and the non-Tauri init path.
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("SPDFApplication remaining coverage")
class SPDFApplicationExtraTest {

    @Mock private AppConfig appConfig;
    @Mock private Environment env;
    @Mock private ApplicationProperties applicationProperties;

    @Nested
    @DisplayName("applyCommandLineProperties")
    class ApplyCommandLineProperties {

        @Test
        @DisplayName("--key=value arguments become system properties unless already set")
        void appliesUnsetKeysOnly() {
            String fresh = "spdf.test.cli.fresh";
            String preset = "spdf.test.cli.preset";
            System.setProperty(preset, "kept");
            try {
                SPDFApplication.applyCommandLineProperties(
                        new String[] {"--" + fresh + "=on", "--" + preset + "=ignored", "plain"});
                assertThat(System.getProperty(fresh)).isEqualTo("on");
                assertThat(System.getProperty(preset)).isEqualTo("kept");
            } finally {
                System.clearProperty(fresh);
                System.clearProperty(preset);
            }
        }

        @Test
        @DisplayName("null args are ignored")
        void nullArgs() {
            SPDFApplication.applyCommandLineProperties(null);
        }
    }

    @Nested
    @DisplayName("setServerPortStatic")
    class SetServerPortStatic {

        @Test
        @DisplayName("'auto' maps to Spring's 0 (auto-assign) port")
        void autoMapsToZero() {
            SPDFApplication.setServerPortStatic("auto");
            assertThat(SPDFApplication.getStaticPort()).isEqualTo("0");
        }

        @Test
        @DisplayName("'AUTO' is matched case-insensitively")
        void autoCaseInsensitive() {
            SPDFApplication.setServerPortStatic("AUTO");
            assertThat(SPDFApplication.getStaticPort()).isEqualTo("0");
        }

        @Test
        @DisplayName("an explicit port is stored verbatim")
        void explicitPort() {
            SPDFApplication.setServerPortStatic("8443");
            assertThat(SPDFApplication.getStaticPort()).isEqualTo("8443");
        }
    }

    @Nested
    @DisplayName("init (non-Tauri, browser disabled)")
    class InitNonTauri {

        @Test
        @DisplayName("populates the static URL fields without opening a browser")
        void initBrowserDisabled() {
            System.clearProperty("STIRLING_PDF_TAURI_MODE");
            when(appConfig.getBackendUrl()).thenReturn("http://localhost");
            when(appConfig.getContextPath()).thenReturn("/app");
            when(appConfig.getServerPort()).thenReturn("9000");
            when(env.getProperty("BROWSER_OPEN")).thenReturn(null);

            SPDFApplication app = new SPDFApplication(appConfig, env);
            app.init();

            assertThat(SPDFApplication.getStaticBaseUrl()).isEqualTo("http://localhost:9000");
            assertThat(SPDFApplication.getStaticContextPath()).isEqualTo("/app");
            assertThat(SPDFApplication.getStaticPort()).isEqualTo("9000");
        }
    }

    @Test
    @DisplayName("getStaticBaseUrl reflects the most recent init")
    void staticBaseUrlReflectsInit() {
        AppConfig cfg = mock(AppConfig.class);
        when(cfg.getBackendUrl()).thenReturn("https://example.org");
        when(cfg.getContextPath()).thenReturn("/");
        when(cfg.getServerPort()).thenReturn("443");
        Environment e = mock(Environment.class);
        when(e.getProperty("BROWSER_OPEN")).thenReturn("false");

        new SPDFApplication(cfg, e).init();

        // default https port 443 is omitted from the normalized base url
        assertThat(SPDFApplication.getStaticBaseUrl()).isEqualTo("https://example.org");
    }
}
