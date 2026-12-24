package stirling.software.proprietary.security.configuration;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.header.HeaderWriterFilter;

import stirling.software.proprietary.security.filter.EnterpriseEndpointFilter;

/**
 * Lets Prometheus scrape without credentials on a management port kept inside the private network.
 * Off by default; the public port always needs a login.
 */
@Configuration
@ConditionalOnProperty(name = "stirling.metrics.open-management-port", havingValue = "true")
public class MetricsPortSecurityConfiguration {

    static final String METRICS_PATH = "/actuator/prometheus";

    @Bean
    @Order(0)
    SecurityFilterChain metricsPortFilterChain(
            HttpSecurity http,
            EnterpriseEndpointFilter licenseFilter,
            @Value("${management.server.port:0}") int managementPort,
            @Value("${server.port:8080}") int serverPort)
            throws Exception {
        requireSeparatePort(managementPort, serverPort);
        http.securityMatcher(
                        request ->
                                request.getLocalPort() == managementPort
                                        && METRICS_PATH.equals(request.getRequestURI()))
                .csrf(AbstractHttpConfigurer::disable)
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                // The licence check otherwise runs only on the main port
                .addFilterBefore(licenseFilter, HeaderWriterFilter.class)
                .authorizeHttpRequests(auth -> auth.anyRequest().permitAll());
        return http.build();
    }

    static void requireSeparatePort(int managementPort, int serverPort) {
        if (managementPort <= 0 || managementPort == serverPort) {
            throw new IllegalStateException(
                    "stirling.metrics.open-management-port needs management.server.port set to a"
                            + " port other than server.port, or metrics would be public.");
        }
    }
}
