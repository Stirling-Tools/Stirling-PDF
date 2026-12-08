package stirling.software.common.web;

import java.lang.reflect.Method;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import org.jboss.resteasy.reactive.server.ServerRequestFilter;

import jakarta.ws.rs.Path;
import jakarta.ws.rs.Priorities;
import jakarta.ws.rs.container.ContainerRequestContext;
import jakarta.ws.rs.container.ResourceInfo;

import stirling.software.common.web.error.NoResourceFoundException;

/**
 * Answers 404 for {@code /path/} when the matched route was declared as {@code /path}, as Spring 6+
 * did once trailing-slash matching was removed; JAX-RS would otherwise serve it.
 */
public class TrailingSlashFilter {

    private static final Map<Method, Boolean> STRICT = new ConcurrentHashMap<>();

    @ServerRequestFilter(priority = Priorities.USER - 10)
    public void rejectTrailingSlash(ContainerRequestContext request, ResourceInfo resource) {
        String path = request.getUriInfo().getPath();
        if (path == null || path.length() <= 1 || !path.endsWith("/")) {
            return;
        }
        Method method = resource == null ? null : resource.getResourceMethod();
        if (method != null
                && STRICT.computeIfAbsent(
                        method, m -> rejectsTrailingSlash(m, resource.getResourceClass()))) {
            throw new NoResourceFoundException(
                    request.getMethod(), request.getUriInfo().getRequestUri().getRawPath());
        }
    }

    /** True when the declared template neither ends in a slash nor ends in a regex variable. */
    static boolean rejectsTrailingSlash(Method method, Class<?> resourceClass) {
        Path classPath = resourceClass == null ? null : resourceClass.getAnnotation(Path.class);
        Path methodPath = method.getAnnotation(Path.class);
        if (classPath == null && methodPath == null) {
            return false;
        }
        String template =
                (classPath == null ? "" : classPath.value())
                        + (methodPath == null ? "" : methodPath.value());
        if (template.isEmpty() || template.endsWith("/")) {
            return false;
        }
        int lastSegment = template.lastIndexOf('/');
        String last = template.substring(lastSegment + 1);
        return !(last.contains("{") && last.contains(":"));
    }
}
