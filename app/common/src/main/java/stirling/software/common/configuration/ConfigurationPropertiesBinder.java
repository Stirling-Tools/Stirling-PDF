package stirling.software.common.configuration;

import org.eclipse.microprofile.config.ConfigProvider;

import jakarta.annotation.PostConstruct;
import jakarta.annotation.Priority;
import jakarta.interceptor.Interceptor;
import jakarta.interceptor.InvocationContext;

import stirling.software.common.annotations.ConfigurationProperties;
import stirling.software.common.util.Annotations;

/** Fills {@link ConfigurationProperties} beans from config once they are constructed. */
@ConfigurationProperties
@Interceptor
@Priority(Interceptor.Priority.PLATFORM_BEFORE)
public class ConfigurationPropertiesBinder {

    @PostConstruct
    void bind(InvocationContext ctx) throws Exception {
        Object target = ctx.getTarget();
        ConfigurationProperties ann =
                Annotations.userClass(target.getClass())
                        .getAnnotation(ConfigurationProperties.class);
        String prefix = ann == null ? "" : ann.prefix().isEmpty() ? ann.value() : ann.prefix();
        new RelaxedConfigBinder(ConfigProvider.getConfig()).bind(prefix, target);
        ctx.proceed();
    }
}
