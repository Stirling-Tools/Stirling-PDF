package stirling.software.proprietary.security.configuration;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.actuate.autoconfigure.web.server.ConditionalOnManagementPort;
import org.springframework.boot.actuate.autoconfigure.web.server.ManagementPortType;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.header.HeaderWriterFilter;

import stirling.software.proprietary.security.filter.EnterpriseEndpointFilter;

/** Lets Prometheus scrape without a login on a private management port, never on the public one. */
@Configuration
@ConditionalOnManagementPort(ManagementPortType.DIFFERENT)
@ConditionalOnProperty(name = "stirling.metrics.open-management-port", havingValue = "true")
public class MetricsPortSecurityConfiguration {

    @Bean
    @Order(0)
    SecurityFilterChain metricsPortFilterChain(
            HttpSecurity http,
            EnterpriseEndpointFilter licenseFilter,
            @Value("${management.server.port}") int managementPort) {
        return http.securityMatcher(
                        request ->
                                request.getLocalPort() == managementPort
                                        && "/actuator/prometheus".equals(request.getRequestURI()))
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                // The licence check otherwise runs only on the main port
                .addFilterBefore(licenseFilter, HeaderWriterFilter.class)
                .authorizeHttpRequests(auth -> auth.anyRequest().permitAll())
                .build();
    }
}
