package stirling.software.common.web.mvc;

import stirling.software.common.web.resource.ResourceHandlerRegistry;

/** Beans implementing this register {@link HandlerInterceptor}s and static resource handlers. */
public interface WebMvcConfigurer {
    default void addInterceptors(InterceptorRegistry registry) {}

    default void addResourceHandlers(ResourceHandlerRegistry registry) {}
}
