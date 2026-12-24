package stirling.software.SPDF.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.when;

import org.eclipse.jetty.server.Server;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.MockedStatic;

import stirling.software.common.service.MobileScannerService;
import stirling.software.common.util.GeneralUtils;

class MobileLanListenerTest {

    private static final String TAURI_MODE = "STIRLING_PDF_TAURI_MODE";

    @ParameterizedTest
    @ValueSource(strings = {"127.0.0.1", "::1", "localhost", " 127.0.0.1 "})
    void loopbackAddressesCount(String address) {
        assertTrue(MobileLanListener.isLoopbackAddress(address));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "0.0.0.0", "192.168.1.20", "::"})
    void otherAddressesDoNot(String address) {
        assertFalse(MobileLanListener.isLoopbackAddress(address));
    }

    @Test
    void staysOffOutsideTheDesktopApp() {
        MobileLanListener listener =
                new MobileLanListener(mock(MobileScannerService.class), "127.0.0.1");

        assertFalse(listener.isEnabled());
        assertTrue(listener.open().isEmpty());
    }

    @Test
    void opensOnlyWhileASessionIsLive() throws Exception {
        MobileScannerService sessions = mock(MobileScannerService.class);
        Server server = new Server();
        System.setProperty(TAURI_MODE, "true");
        try (MockedStatic<GeneralUtils> utils = mockStatic(GeneralUtils.class)) {
            utils.when(GeneralUtils::getLocalNetworkIp).thenReturn("127.0.0.1");
            MobileLanListener listener = new MobileLanListener(sessions, "127.0.0.1");
            listener.customize(server);
            server.start();

            assertTrue(listener.open().isEmpty());
            assertEquals(0, server.getConnectors().length);

            when(sessions.hasLiveSessions()).thenReturn(true);
            String url = listener.open().orElseThrow();
            assertEquals(url, listener.open().orElseThrow());
            assertEquals(1, server.getConnectors().length);

            when(sessions.hasLiveSessions()).thenReturn(false);
            listener.closeIfIdle();
            assertEquals(0, server.getConnectors().length);
        } finally {
            System.clearProperty(TAURI_MODE);
            server.stop();
        }
    }
}
