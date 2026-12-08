package stirling.software.proprietary.security.configuration;

import jakarta.enterprise.context.ApplicationScoped;

import lombok.RequiredArgsConstructor;

import stirling.software.common.web.mvc.InterceptorRegistry;
import stirling.software.common.web.mvc.WebMvcConfigurer;
import stirling.software.proprietary.security.filter.ParticipantRateLimitInterceptor;

@ApplicationScoped
@RequiredArgsConstructor
public class ProprietaryWebMvcConfig implements WebMvcConfigurer {

    private final ParticipantRateLimitInterceptor participantRateLimitInterceptor;

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(participantRateLimitInterceptor)
                .addPathPatterns("/api/v1/workflow/participant/**");
    }
}
