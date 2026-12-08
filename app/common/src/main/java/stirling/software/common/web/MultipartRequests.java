package stirling.software.common.web;

import java.util.ArrayList;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.jboss.resteasy.reactive.server.core.CurrentRequestManager;
import org.jboss.resteasy.reactive.server.core.ResteasyReactiveRequestContext;
import org.jboss.resteasy.reactive.server.core.multipart.DefaultFileUpload;
import org.jboss.resteasy.reactive.server.core.multipart.FormData;
import org.jboss.resteasy.reactive.server.multipart.FormValue;

import io.quarkus.arc.Arc;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validator;

import stirling.software.common.web.error.MethodArgumentNotValidException;

/**
 * Uploaded files of the current multipart request (Spring's MultipartHttpServletRequest file map).
 * Quarkus REST parses the body and deletes the temp files when the request ends.
 */
public final class MultipartRequests {

    static final String FILES_ATTR = MultipartRequests.class.getName() + ".FILES";

    private MultipartRequests() {}

    /** Name to files; empty for non-multipart requests. Valid until the request completes. */
    @SuppressWarnings("unchecked")
    public static MultiValueMap<String, MultipartFile> getMultiFileMap(HttpServletRequest request) {
        Object cached = request == null ? null : request.getAttribute(FILES_ATTR);
        if (cached instanceof MultiValueMap<?, ?> map) {
            return (MultiValueMap<String, MultipartFile>) map;
        }
        LinkedMultiValueMap<String, MultipartFile> files = fromCurrentRequest();
        if (request != null && files != null) {
            request.setAttribute(FILES_ATTR, files);
        }
        return files == null ? new LinkedMultiValueMap<>() : files;
    }

    private static LinkedMultiValueMap<String, MultipartFile> fromCurrentRequest() {
        ResteasyReactiveRequestContext ctx;
        try {
            ctx = CurrentRequestManager.get();
        } catch (RuntimeException e) {
            return null;
        }
        if (ctx == null) {
            return null;
        }
        FormData form = ctx.getFormData();
        if (form == null) {
            return null;
        }
        LinkedMultiValueMap<String, MultipartFile> out = new LinkedMultiValueMap<>();
        for (String name : form) {
            Deque<FormValue> values = form.get(name);
            if (values == null) continue;
            for (FormValue v : values) {
                if (v.isFileItem()) {
                    out.add(name, MultipartFiles.of(new DefaultFileUpload(name, v)));
                }
            }
        }
        return out;
    }

    /**
     * Spring's indexed binding: parts named {@code prefix[i].field}, grouped by index in order.
     * Each map holds a field's FormValue (text or file).
     */
    public static List<Map<String, FormValue>> indexedParts(String prefix) {
        ResteasyReactiveRequestContext ctx = CurrentRequestManager.get();
        if (ctx == null) {
            // Off the request thread the parts are gone; binding must happen at controller entry
            throw new IllegalStateException(
                    "No current request to read " + prefix + "[i] parts from");
        }
        FormData form = ctx.getFormData();
        if (form == null) {
            return List.of();
        }
        Pattern pattern = Pattern.compile(Pattern.quote(prefix) + "\\[(\\d+)]\\.(.+)");
        TreeMap<Integer, Map<String, FormValue>> byIndex = new TreeMap<>();
        for (String name : form) {
            Matcher m = pattern.matcher(name);
            Deque<FormValue> values = form.get(name);
            if (!m.matches() || values == null || values.isEmpty()) {
                continue;
            }
            byIndex.computeIfAbsent(Integer.parseInt(m.group(1)), i -> new LinkedHashMap<>())
                    .put(m.group(2), values.getFirst());
        }
        return new ArrayList<>(byIndex.values());
    }

    /** A file part as a MultipartFile, else null. */
    public static MultipartFile file(String name, FormValue value) {
        return value != null && value.isFileItem()
                ? MultipartFiles.of(new DefaultFileUpload(name, value))
                : null;
    }

    /** Text value of a part, else null. */
    public static String text(FormValue value) {
        return value == null || value.isFileItem() ? null : value.getValue();
    }

    /** Validates manually bound items as {@code @Valid} did; violations become a 400. */
    /** Validates each item, reporting fields as {@code prefix[i].field} like Spring's binder. */
    public static <T> List<T> validated(String prefix, List<T> items) {
        Validator validator = Arc.container().instance(Validator.class).get();
        List<MethodArgumentNotValidException.FieldError> errors = new ArrayList<>();
        for (int i = 0; i < items.size(); i++) {
            for (ConstraintViolation<T> v : validator.validate(items.get(i))) {
                String field =
                        prefix
                                + "["
                                + i
                                + "]."
                                + MethodArgumentNotValidException.field(v.getPropertyPath());
                errors.add(new MethodArgumentNotValidException.FieldError(field, v.getMessage()));
            }
        }
        if (!errors.isEmpty()) {
            throw new MethodArgumentNotValidException(errors);
        }
        return items;
    }
}
