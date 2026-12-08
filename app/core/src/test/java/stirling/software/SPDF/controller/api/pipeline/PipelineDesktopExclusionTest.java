package stirling.software.SPDF.controller.api.pipeline;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import stirling.software.common.configuration.Conditions;

/** The pipeline engine must never run on the desktop bundle, where work would go unmetered. */
class PipelineDesktopExclusionTest {

    private static final String TAURI_PROP = "STIRLING_PDF_TAURI_MODE";

    private static boolean wired(String tauriMode) {
        if (tauriMode == null) {
            System.clearProperty(TAURI_PROP);
        } else {
            System.setProperty(TAURI_PROP, tauriMode);
        }
        Conditions.reset();
        boolean scanner = Conditions.isActive(PipelineDirectoryProcessor.class);
        boolean route = Conditions.isActive(PipelineController.class);
        assertThat(scanner).as("scanner and route share one guard").isEqualTo(route);
        return scanner;
    }

    @AfterEach
    void tearDown() {
        System.clearProperty(TAURI_PROP);
        Conditions.reset();
    }

    @Test
    void scheduledScannerAndRouteAreAbsentInTheDesktopBundle() {
        assertThat(wired("true")).isFalse();
    }

    @Test
    void scheduledScannerAndRouteWireOnAServer() {
        // Absent property is the server case, so the guard must not fail closed.
        assertThat(wired(null)).isTrue();
    }

    @Test
    void anExplicitlyFalsePropertyStillWiresOnAServer() {
        assertThat(wired("false")).isTrue();
    }
}
