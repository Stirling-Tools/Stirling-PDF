package stirling.software.SPDF.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URL;
import java.util.Arrays;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

/**
 * Verifies desktop-only filtering of auto-configurations that cannot activate without extra jars.
 */
@DisplayName("DesktopAutoConfigurationImportFilter")
class DesktopAutoConfigurationImportFilterTest {

    private static final String PROPRIETARY_MARKER =
            "stirling/software/proprietary/security/configuration/SecurityConfiguration.class";

    private static final String SAMPLE_UNUSED =
            "org.springdoc.core.configuration.SpringDocKotlinConfiguration";

    private static final String SAMPLE_USED =
            "org.springframework.boot.webmvc.autoconfigure.WebMvcAutoConfiguration";

    private static DesktopAutoConfigurationImportFilter filter(
            boolean desktopMode, boolean proprietaryPresent) {
        MockEnvironment environment = new MockEnvironment();
        if (desktopMode) {
            environment.setProperty(
                    DesktopAutoConfigurationImportFilter.DESKTOP_MODE_PROPERTY, "true");
        }
        DesktopAutoConfigurationImportFilter filter = new DesktopAutoConfigurationImportFilter();
        filter.setEnvironment(environment);
        filter.setBeanClassLoader(
                new ClassLoader(DesktopAutoConfigurationImportFilterTest.class.getClassLoader()) {
                    @Override
                    public URL getResource(String name) {
                        if (name.endsWith(PROPRIETARY_MARKER)) {
                            return proprietaryPresent
                                    ? DesktopAutoConfigurationImportFilterTest.class.getResource(
                                            "/")
                                    : null;
                        }
                        return super.getResource(name);
                    }
                });
        return filter;
    }

    @Test
    @DisplayName("filters all unused desktop auto-configurations in desktop core mode")
    void filtersUnusedInDesktopCoreMode() {
        String[] candidates =
                DesktopAutoConfigurationImportFilter.DESKTOP_UNUSED_AUTO_CONFIGURATIONS.stream()
                        .sorted()
                        .toArray(String[]::new);
        boolean[] matches = filter(true, false).match(candidates, null);
        assertThat(matches).containsOnly(false);
    }

    @Test
    @DisplayName("keeps active and unrelated auto-configurations")
    void keepsUsedAndUnknown() {
        String[] candidates = {SAMPLE_USED, SAMPLE_UNUSED, "org.example.UnknownAutoConfiguration"};
        boolean[] matches = filter(true, false).match(candidates, null);
        assertThat(matches).containsExactly(true, false, true);
    }

    @Test
    @DisplayName("keeps null entries as match-all")
    void keepsNullEntries() {
        boolean[] matches = filter(true, false).match(new String[] {null}, null);
        assertThat(matches).containsExactly(true);
    }

    @Test
    @DisplayName("does nothing outside desktop mode")
    void inactiveOutsideDesktopMode() {
        String[] candidates = {SAMPLE_USED, SAMPLE_UNUSED};
        assertThat(filter(false, false).match(candidates, null)).containsOnly(true);
    }

    @Test
    @DisplayName("does nothing when the proprietary module is on the classpath")
    void inactiveForProprietaryJar() {
        String[] candidates = {SAMPLE_USED, SAMPLE_UNUSED};
        assertThat(filter(true, true).match(candidates, null)).containsOnly(true);
    }

    @Test
    @DisplayName("filtered class list contains only well-formed unique class names")
    void listIsWellFormed() {
        assertThat(
                        DesktopAutoConfigurationImportFilter.DESKTOP_UNUSED_AUTO_CONFIGURATIONS
                                .stream()
                                .filter(name -> !name.matches("[A-Za-z0-9_$.]+"))
                                .count())
                .isZero();
        assertThat(
                        Arrays.stream(
                                        DesktopAutoConfigurationImportFilter
                                                .DESKTOP_UNUSED_AUTO_CONFIGURATIONS
                                                .toArray(String[]::new))
                                .distinct()
                                .count())
                .isEqualTo(
                        DesktopAutoConfigurationImportFilter.DESKTOP_UNUSED_AUTO_CONFIGURATIONS
                                .size());
    }
}
