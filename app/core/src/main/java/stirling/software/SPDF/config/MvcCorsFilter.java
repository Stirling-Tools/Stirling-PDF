package stirling.software.SPDF.config;

import java.io.IOException;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;

import stirling.software.common.annotations.Order;
import stirling.software.common.annotations.Ordered;
import stirling.software.common.security.web.CorsFilter;
import stirling.software.common.security.web.UrlBasedCorsConfigurationSource;

/**
 * Spring MVC's CORS handling: runs after the security chain, so an origin the security CORS filter
 * already answered is left alone.
 */
@ApplicationScoped
@Order(Ordered.LOWEST_PRECEDENCE - 100)
public class MvcCorsFilter implements Filter {

    private final WebMvcConfig webMvcConfig;
    private volatile CorsFilter delegate;

    public MvcCorsFilter(WebMvcConfig webMvcConfig) {
        this.webMvcConfig = webMvcConfig;
    }

    @Override
    public void doFilter(ServletRequest request, ServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        delegate().doFilter(request, response, chain);
    }

    private CorsFilter delegate() {
        CorsFilter d = delegate;
        if (d == null) {
            synchronized (this) {
                if (delegate == null) {
                    UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
                    source.registerCorsConfiguration("/**", webMvcConfig.corsConfiguration());
                    delegate = new CorsFilter(source);
                }
                d = delegate;
            }
        }
        return d;
    }
}
