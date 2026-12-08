package stirling.software.common.util;

import static org.junit.jupiter.api.Assertions.*;

import java.util.List;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class AppArgsCaptureTest {

    private AppArgsCapture capture;

    @BeforeEach
    void setUp() {
        capture = new AppArgsCapture();
        AppArgsCapture.APP_ARGS.set(List.of());
    }

    @Test
    void run_withArgs_capturesArgs() {
        capture.run(new String[] {"--server.port=8080", "--debug"});
        assertEquals(List.of("--server.port=8080", "--debug"), AppArgsCapture.APP_ARGS.get());
    }

    @Test
    void run_withNoArgs_capturesEmptyList() {
        capture.run(new String[] {});
        assertEquals(List.of(), AppArgsCapture.APP_ARGS.get());
    }

    @Test
    void run_calledTwice_overwritesPreviousArgs() {
        capture.run(new String[] {"--first"});
        assertEquals(List.of("--first"), AppArgsCapture.APP_ARGS.get());
        capture.run(new String[] {"--second", "--third"});
        assertEquals(List.of("--second", "--third"), AppArgsCapture.APP_ARGS.get());
    }

    @Test
    void appArgs_defaultValue_isEmptyList() {
        // After setUp resets it
        assertTrue(AppArgsCapture.APP_ARGS.get().isEmpty());
    }
}
