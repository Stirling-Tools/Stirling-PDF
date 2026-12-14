package stirling.software.common.configuration;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class PostHogConfig {

    @Bean
    public PostHogClientFactory postHogClientFactory(
            @Value("${posthog.api.key}") String apiKey, @Value("${posthog.host}") String host) {
        return () -> new BatchedPostHogHttpClient(apiKey, host);
    }
}
