package stirling.software.common.web.mvc;

import java.util.ArrayList;
import java.util.List;

import stirling.software.common.web.PathTemplate;

/** One interceptor with its include/exclude path patterns (Ant style, context-path relative). */
public class InterceptorRegistration {
    private final HandlerInterceptor interceptor;
    private final List<PathTemplate> includes = new ArrayList<>();
    private final List<PathTemplate> excludes = new ArrayList<>();
    private int order;

    InterceptorRegistration(HandlerInterceptor interceptor) {
        this.interceptor = interceptor;
    }

    public InterceptorRegistration addPathPatterns(String... patterns) {
        for (String p : patterns) includes.add(PathTemplate.parse(p));
        return this;
    }

    public InterceptorRegistration addPathPatterns(List<String> patterns) {
        return addPathPatterns(patterns.toArray(String[]::new));
    }

    public InterceptorRegistration excludePathPatterns(String... patterns) {
        for (String p : patterns) excludes.add(PathTemplate.parse(p));
        return this;
    }

    public InterceptorRegistration excludePathPatterns(List<String> patterns) {
        return excludePathPatterns(patterns.toArray(String[]::new));
    }

    public InterceptorRegistration order(int order) {
        this.order = order;
        return this;
    }

    public int getOrder() {
        return order;
    }

    public HandlerInterceptor getInterceptor() {
        return interceptor;
    }

    public boolean matches(String path) {
        for (PathTemplate e : excludes) {
            if (e.matches(path)) return false;
        }
        if (includes.isEmpty()) return true;
        for (PathTemplate i : includes) {
            if (i.matches(path)) return true;
        }
        return false;
    }
}
