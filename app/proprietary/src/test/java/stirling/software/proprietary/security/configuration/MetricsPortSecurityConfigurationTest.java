package stirling.software.proprietary.security.configuration;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.Test;

class MetricsPortSecurityConfigurationTest {

    @Test
    void refusesToOpenThePublicPort() {
        assertThrows(IllegalStateException.class, () -> check(0, 8080));
        assertThrows(IllegalStateException.class, () -> check(8080, 8080));
        assertDoesNotThrow(() -> check(9090, 8080));
    }

    private static void check(int managementPort, int serverPort) {
        MetricsPortSecurityConfiguration.requireSeparatePort(managementPort, serverPort);
    }
}
