package stirling.software.common.web;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.jboss.resteasy.reactive.server.ServerRequestFilter;
import org.jboss.resteasy.reactive.server.core.ResteasyReactiveRequestContext;
import org.jboss.resteasy.reactive.server.core.multipart.FormData;
import org.jboss.resteasy.reactive.server.multipart.FormValue;
import org.jboss.resteasy.reactive.server.spi.ResteasyReactiveContainerRequestContext;

import jakarta.ws.rs.Priorities;
import jakarta.ws.rs.container.ResourceInfo;

/**
 * Reshapes form data the way Spring's binder read it: {@code name[i]} parts join collection field
 * {@code name}, and one comma-separated value fills a scalar collection or array.
 */
public class FormCollectionBindingFilter {

    private static final Pattern INDEXED = Pattern.compile("(.+)\\[(\\d{1,9})]");

    // After FormOrQueryParamsFilter so query values copied into the form are reshaped too
    @FormOrQueryParams
    @ServerRequestFilter(readBody = true, priority = Priorities.USER + 10)
    public void reshape(ResteasyReactiveContainerRequestContext request, ResourceInfo resource) {
        Method method = resource == null ? null : resource.getResourceMethod();
        if (method == null) {
            return;
        }
        FormCollectionFields fields = FormCollectionFields.of(method);
        FormData form =
                ((ResteasyReactiveRequestContext) request.getServerRequestContext()).getFormData();
        if (form != null && !fields.isEmpty()) {
            apply(form, fields);
        }
    }

    static void apply(FormData form, FormCollectionFields fields) {
        joinIndexed(form, fields);
        for (String name : fields.splittable()) {
            splitCommaValue(form, name);
        }
    }

    private static void joinIndexed(FormData form, FormCollectionFields fields) {
        Map<String, TreeMap<Integer, String>> byBase = new TreeMap<>();
        for (String key : form) {
            Matcher m = INDEXED.matcher(key);
            if (m.matches() && fields.collections().contains(m.group(1))) {
                byBase.computeIfAbsent(m.group(1), b -> new TreeMap<>())
                        .put(Integer.parseInt(m.group(2)), key);
            }
        }
        byBase.forEach(
                (base, keys) -> {
                    List<FormValue> moved = new ArrayList<>();
                    keys.values().forEach(key -> moved.addAll(form.remove(key)));
                    target(form, base).addAll(moved);
                });
    }

    private static void splitCommaValue(FormData form, String name) {
        Deque<FormValue> values = form.get(name);
        if (values == null || values.size() != 1) {
            return;
        }
        FormValue only = values.getFirst();
        String text = only.isFileItem() ? null : only.getValue();
        if (text == null || text.indexOf(',') < 0 || looksLikeJson(text)) {
            return;
        }
        values.clear();
        // Empty items are dropped so "1,2," still binds to numbers
        for (String part : text.split(",")) {
            if (!part.isBlank()) {
                form.add(name, part.trim());
            }
        }
    }

    private static boolean looksLikeJson(String text) {
        String t = text.strip();
        return t.startsWith("[") || t.startsWith("{");
    }

    // FormData only creates a key through add(), so seed it and drop the placeholder
    private static Deque<FormValue> target(FormData form, String name) {
        Deque<FormValue> existing = form.get(name);
        if (existing != null) {
            return existing;
        }
        form.add(name, "");
        Deque<FormValue> created = form.get(name);
        created.clear();
        return created;
    }
}
