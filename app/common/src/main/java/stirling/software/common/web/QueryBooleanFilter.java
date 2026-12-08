package stirling.software.common.web;

import java.lang.reflect.Method;
import java.lang.reflect.Parameter;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;

import org.jboss.resteasy.reactive.RestQuery;
import org.jboss.resteasy.reactive.server.ServerRequestFilter;

import jakarta.ws.rs.QueryParam;
import jakarta.ws.rs.container.ContainerRequestContext;
import jakarta.ws.rs.container.ResourceInfo;

/**
 * Rejects a query boolean Spring could not read (anything but true/on/yes/1 or false/off/no/0) with
 * its 400, where JAX-RS would silently bind {@code false}.
 */
public class QueryBooleanFilter {

    private static final Map<Method, List<String>> NAMES = new ConcurrentHashMap<>();

    @ServerRequestFilter
    public void validateBooleans(ContainerRequestContext request, ResourceInfo resource) {
        Method method = resource == null ? null : resource.getResourceMethod();
        if (method == null) {
            return;
        }
        List<String> names = NAMES.computeIfAbsent(method, QueryBooleanFilter::booleanParams);
        if (names.isEmpty()) {
            return;
        }
        Map<String, List<String>> query = request.getUriInfo().getQueryParameters();
        for (String name : names) {
            for (String value : query.getOrDefault(name, List.of())) {
                if (value != null && !value.isBlank()) {
                    SpringScalars.parseBoolean(value);
                }
            }
        }
    }

    static List<String> booleanParams(Method method) {
        return Arrays.stream(method.getParameters())
                .filter(p -> p.getType() == boolean.class || p.getType() == Boolean.class)
                .map(QueryBooleanFilter::queryName)
                .filter(Objects::nonNull)
                .toList();
    }

    private static String queryName(Parameter p) {
        QueryParam queryParam = p.getAnnotation(QueryParam.class);
        if (queryParam != null) {
            return queryParam.value();
        }
        RestQuery restQuery = p.getAnnotation(RestQuery.class);
        if (restQuery == null) {
            return null;
        }
        if (!restQuery.value().isEmpty()) {
            return restQuery.value();
        }
        return p.isNamePresent() ? p.getName() : null;
    }
}
