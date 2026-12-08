package stirling.software.common.web;

import java.lang.reflect.Method;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import org.jboss.resteasy.reactive.server.ServerRequestFilter;

import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.NotSupportedException;
import jakarta.ws.rs.container.ContainerRequestContext;
import jakarta.ws.rs.container.ResourceInfo;

/**
 * Rejects form endpoints called without a Content-Type with 415, as Spring's consumes condition
 * did, instead of running them with every form field null. A blank header counts as missing.
 */
public class MissingContentTypeFilter {

    private static final String CONTENT_TYPE = "Content-Type";

    private static final Map<Method, Boolean> FORM_ONLY = new ConcurrentHashMap<>();

    // Routing fails to parse "" as a media type and answers 400 before the check below
    @ServerRequestFilter(preMatching = true)
    public void dropBlankContentType(ContainerRequestContext request) {
        List<String> values = request.getHeaders().get(CONTENT_TYPE);
        if (values != null && values.stream().allMatch(v -> v == null || v.isBlank())) {
            request.getHeaders().remove(CONTENT_TYPE);
        }
    }

    @ServerRequestFilter
    public void rejectMissingContentType(ContainerRequestContext request, ResourceInfo resource) {
        String header = request.getHeaderString(CONTENT_TYPE);
        if (request.getMediaType() != null || (header != null && !header.isBlank())) {
            return;
        }
        Method method = resource == null ? null : resource.getResourceMethod();
        if (method != null
                && FORM_ONLY.computeIfAbsent(
                        method, m -> consumesOnlyForms(m, resource.getResourceClass()))) {
            throw new NotSupportedException("Content-Type 'null' is not supported");
        }
    }

    static boolean consumesOnlyForms(Method method, Class<?> resourceClass) {
        Consumes consumes = method.getAnnotation(Consumes.class);
        if (consumes == null && resourceClass != null) {
            consumes = resourceClass.getAnnotation(Consumes.class);
        }
        if (consumes == null || consumes.value().length == 0) {
            return false;
        }
        for (String declared : consumes.value()) {
            for (String type : declared.split(",")) {
                if (!isFormType(type)) {
                    return false;
                }
            }
        }
        return true;
    }

    private static boolean isFormType(String type) {
        String base = type.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
        return base.equals("multipart/form-data")
                || base.equals("application/x-www-form-urlencoded");
    }
}
