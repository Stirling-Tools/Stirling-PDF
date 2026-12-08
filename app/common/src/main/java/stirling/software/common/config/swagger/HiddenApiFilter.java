package stirling.software.common.config.swagger;

import java.lang.annotation.Annotation;
import java.lang.reflect.Method;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

import org.eclipse.microprofile.openapi.OASFilter;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.eclipse.microprofile.openapi.models.OpenAPI;
import org.eclipse.microprofile.openapi.models.PathItem;

import io.quarkus.arc.Arc;

import jakarta.enterprise.inject.spi.Bean;
import jakarta.ws.rs.HttpMethod;
import jakarta.ws.rs.Path;

import stirling.software.common.annotations.api.HiddenApi;
import stirling.software.common.configuration.Conditions;

/**
 * Drops {@link HiddenApi} and runtime-inactive resource operations, as springdoc never saw them.
 */
public class HiddenApiFilter implements OASFilter {

    /** Resource scan: hidden operations, their tags, and each visible operation's Java method. */
    record Scan(
            Set<String> hidden, Set<String> hiddenTags, java.util.Map<String, String> methods) {}

    private static volatile Scan scan;

    static Scan scan() {
        Scan s = scan;
        if (s == null) {
            Set<String> tags = new HashSet<>();
            java.util.Map<String, String> methods = new java.util.HashMap<>();
            Set<String> hidden = hiddenOperations(tags, methods);
            scan = s = new Scan(hidden, tags, methods);
        }
        return s;
    }

    @Override
    public void filterOpenAPI(OpenAPI openAPI) {
        if (openAPI.getPaths() == null) {
            return;
        }
        Scan s = scan();
        for (String op : s.hidden()) {
            int space = op.indexOf(' ');
            PathItem.HttpMethod method = PathItem.HttpMethod.valueOf(op.substring(0, space));
            String path = op.substring(space + 1);
            PathItem item = openAPI.getPaths().getPathItem(path);
            if (item == null) {
                continue;
            }
            item.setOperation(method, null);
            if (item.getOperations() == null || item.getOperations().isEmpty()) {
                openAPI.getPaths().removePathItem(path);
            }
        }
        dropUnusedTags(openAPI, s.hiddenTags());
    }

    /** Top-level tags declared only by hidden resources. */
    private static void dropUnusedTags(OpenAPI openAPI, Set<String> hiddenTags) {
        if (openAPI.getTags() == null || hiddenTags.isEmpty()) {
            return;
        }
        Set<String> used = new HashSet<>();
        openAPI.getPaths()
                .getPathItems()
                .values()
                .forEach(
                        item ->
                                item.getOperations()
                                        .values()
                                        .forEach(
                                                op -> {
                                                    if (op.getTags() != null) {
                                                        used.addAll(op.getTags());
                                                    }
                                                }));
        openAPI.setTags(
                openAPI.getTags().stream()
                        .filter(
                                t ->
                                        used.contains(t.getName())
                                                || !hiddenTags.contains(t.getName()))
                        .toList());
    }

    /** "METHOD /path" of hidden or inactive resources, unless an active resource serves it too. */
    static Set<String> hiddenOperations(
            Set<String> hiddenTags, java.util.Map<String, String> methods) {
        Set<String> hidden = new HashSet<>();
        Set<String> visible = new HashSet<>();
        for (Bean<?> bean : Arc.container().beanManager().getBeans(Object.class)) {
            Class<?> type = bean.getBeanClass();
            if (!type.isAnnotationPresent(Path.class)) {
                continue;
            }
            // Runtime-inactive resources were never registered under Spring either
            boolean hideAll =
                    type.isAnnotationPresent(HiddenApi.class) || !Conditions.isActive(type);
            if (hideAll) {
                for (Tag tag : type.getAnnotationsByType(Tag.class)) {
                    hiddenTags.add(tag.name());
                }
            }
            String base = type.getAnnotation(Path.class).value();
            for (Method m : type.getMethods()) {
                String verb = verb(m);
                if (verb == null) {
                    continue;
                }
                Path p = m.getAnnotation(Path.class);
                String op = verb + " " + join(base, p == null ? "" : p.value());
                boolean inactive = hideAll || !Conditions.isActive(m);
                (inactive ? hidden : visible).add(op);
                if (!inactive) {
                    methods.putIfAbsent(op, m.getName());
                }
            }
        }
        hidden.removeAll(visible);
        return hidden;
    }

    private static String verb(Method m) {
        for (Annotation a : m.getAnnotations()) {
            HttpMethod http = a.annotationType().getAnnotation(HttpMethod.class);
            if (http != null) {
                return http.value().toUpperCase(Locale.ROOT);
            }
        }
        return null;
    }

    static String join(String base, String sub) {
        String path = ("/" + base + "/" + sub).replaceAll("/+", "/");
        // Strip regex constraints: {id: [0-9]+} -> {id}
        path = path.replaceAll("\\{\\s*([^}:\\s]+)\\s*:[^}]*}", "{$1}");
        return path.length() > 1 && path.endsWith("/")
                ? path.substring(0, path.length() - 1)
                : path;
    }
}
