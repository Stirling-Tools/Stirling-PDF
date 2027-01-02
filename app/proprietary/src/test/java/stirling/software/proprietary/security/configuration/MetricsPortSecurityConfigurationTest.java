package stirling.software.proprietary.security.configuration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.WebApplicationContextRunner;
import org.springframework.context.annotation.Configuration;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.web.SecurityFilterChain;

import stirling.software.common.service.LicenseServiceInterface;
import stirling.software.proprietary.security.filter.EnterpriseEndpointFilter;

class MetricsPortSecurityConfigurationTest {

    private final WebApplicationContextRunner runner =
            new WebApplicationContextRunner()
                    .withUserConfiguration(Security.class, MetricsPortSecurityConfiguration.class)
                    .withBean(EnterpriseEndpointFilter.class, mock(LicenseServiceInterface.class))
                    .withPropertyValues("stirling.metrics.open-management-port=true");

    @Test
    void opensOnlyMetricsOnTheManagementPort() {
        runner.withPropertyValues("management.server.port=9090")
                .run(
                        context -> {
                            var chain = context.getBean(SecurityFilterChain.class);
                            assertThat(chain.matches(request("prometheus", 9090))).isTrue();
                            assertThat(chain.matches(request("prometheus", 8080))).isFalse();
                            assertThat(chain.matches(request("env", 9090))).isFalse();
                            assertThat(chain.getFilters())
                                    .hasAtLeastOneElementOfType(EnterpriseEndpointFilter.class);
                        });
    }

    @Test
    void neverOpensThePublicPort() {
        runner.withPropertyValues("management.server.port=8080")
                .run(c -> assertThat(c).doesNotHaveBean(MetricsPortSecurityConfiguration.class));
    }

    private static MockHttpServletRequest request(String endpoint, int port) {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/actuator/" + endpoint);
        request.setLocalPort(port);
        return request;
    }

    @Configuration
    @EnableWebSecurity
    static class Security {}
}
