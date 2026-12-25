package stirling.software.proprietary.security.configuration;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.MapPropertySource;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockServletContext;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.filter.DelegatingFilterProxy;

import stirling.software.common.service.LicenseServiceInterface;
import stirling.software.proprietary.security.filter.EnterpriseEndpointFilter;

class MetricsPortSecurityConfigurationTest {

    @Test
    void refusesToOpenThePublicPort() {
        assertThrows(IllegalStateException.class, () -> check(0, 8080));
        assertThrows(IllegalStateException.class, () -> check(8080, 8080));
        assertDoesNotThrow(() -> check(9090, 8080));
    }

    @Test
    void opensOnlyMetricsReadsOnTheManagementPort() throws Exception {
        AtomicBoolean licensed = new AtomicBoolean(true);
        LicenseServiceInterface license = mock(LicenseServiceInterface.class);
        when(license.isRunningProOrHigher()).thenAnswer(i -> licensed.get());
        try (var context = new AnnotationConfigWebApplicationContext()) {
            context.setServletContext(new MockServletContext());
            context.getEnvironment()
                    .getPropertySources()
                    .addFirst(
                            new MapPropertySource(
                                    "test",
                                    Map.of(
                                            "stirling.metrics.open-management-port", "true",
                                            "management.server.port", "9090",
                                            "server.port", "8080")));
            context.addBeanFactoryPostProcessor(
                    f ->
                            f.registerSingleton(
                                    "licenseFilter", new EnterpriseEndpointFilter(license)));
            context.register(TestSecurity.class, MetricsPortSecurityConfiguration.class);
            context.refresh();

            assertEquals(200, status(context, "GET", "/actuator/prometheus", 9090));
            assertEquals(403, status(context, "POST", "/actuator/prometheus", 9090));
            SecurityFilterChain chain = context.getBean(SecurityFilterChain.class);
            assertFalse(chain.matches(request("GET", "/actuator/prometheus", 8080)));
            assertFalse(chain.matches(request("GET", "/actuator/env", 9090)));

            licensed.set(false);
            assertEquals(404, status(context, "GET", "/actuator/prometheus", 9090));
        }
    }

    private static int status(
            AnnotationConfigWebApplicationContext context, String method, String path, int port)
            throws Exception {
        MockHttpServletResponse response = new MockHttpServletResponse();
        new DelegatingFilterProxy("springSecurityFilterChain", context)
                .doFilter(request(method, path, port), response, new MockFilterChain());
        return response.getStatus();
    }

    private static MockHttpServletRequest request(String method, String path, int port) {
        MockHttpServletRequest request = new MockHttpServletRequest(method, path);
        request.setLocalPort(port);
        return request;
    }

    private static void check(int managementPort, int serverPort) {
        MetricsPortSecurityConfiguration.requireSeparatePort(managementPort, serverPort);
    }

    @Configuration
    @EnableWebSecurity
    static class TestSecurity {}
}
