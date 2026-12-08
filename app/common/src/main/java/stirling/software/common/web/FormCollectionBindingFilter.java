package stirling.software.common.web;

import java.lang.reflect.Method;
import java.lang.reflect.Type;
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

import stirling.software.common.web.error.MethodArgumentNotValidException;
import stirling.software.common.web.error.MethodArgumentNotValidException.FieldError;

/**
 * Reshapes form data the way Spring's binder read it: {@code name[i]} parts join collection field
 * {@code name}, one comma-separated value fills a scalar collection or array, numbers and booleans
 * follow Spring's parsing, and a file field holding only text is a binding error.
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
        List<FieldError> errors = new ArrayList<>();
        new TreeMap<>(fields.files()).forEach((name, type) -> checkFiles(form, name, type, errors));
        new TreeMap<>(fields.scalars())
                .forEach((name, type) -> normaliseScalar(form, name, type, errors));
        if (!errors.isEmpty()) {
            throw new MethodArgumentNotValidException(errors);
        }
    }

    private static final String MULTIPART_FILE = "org.springframework.web.multipart.MultipartFile";
    private static final String NO_EDITOR =
            "Cannot convert value of type 'java.lang.String' to required type '"
                    + MULTIPART_FILE
                    + "' for property '%s': no matching editors or conversion strategy found";

    // Spring kept parts without a filename as text, so only named parts count as files
    private static void checkFiles(FormData form, String name, Type type, List<FieldError> errors) {
        Deque<FormValue> values = form.get(name);
        if (values == null || values.isEmpty()) {
            return;
        }
        if (values.stream().anyMatch(FormCollectionBindingFilter::isNamedFile)) {
            values.removeIf(v -> !isNamedFile(v));
            return;
        }
        // Spring's file collections were arrays, so List fields report as MultipartFile[] too
        boolean single = type instanceof Class<?> c && !c.isArray();
        String required = single ? MULTIPART_FILE : MULTIPART_FILE + "[]";
        String property = single ? name : name + "[0]";
        errors.add(conversionError(name, required, String.format(NO_EDITOR, property)));
    }

    private static boolean isNamedFile(FormValue value) {
        return value.isFileItem() && value.getFileName() != null;
    }

    // Blank wrappers stay unbound (Spring bound null); blank primitives fail as Spring's did
    private static void normaliseScalar(
            FormData form, String name, Class<?> type, List<FieldError> errors) {
        Deque<FormValue> values = form.get(name);
        if (values == null || values.isEmpty() || values.stream().anyMatch(FormValue::isFileItem)) {
            return;
        }
        List<String> canonical = new ArrayList<>();
        for (FormValue value : values) {
            String text = value.getValue();
            if (text == null || (text.isBlank() && !type.isPrimitive())) {
                continue;
            }
            try {
                canonical.add(SpringScalars.canonical(type, text));
            } catch (IllegalArgumentException e) {
                errors.add(conversionError(name, type.getTypeName(), e.getMessage()));
                return;
            }
        }
        values.clear();
        canonical.forEach(text -> form.add(name, text));
    }

    private static FieldError conversionError(String name, String required, String cause) {
        return new FieldError(
                name,
                String.format(
                        "Failed to convert property value of type 'java.lang.String' to required"
                                + " type '%s' for property '%s'; %s",
                        required, name, cause));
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
