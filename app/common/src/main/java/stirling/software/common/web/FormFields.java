package stirling.software.common.web;

import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.jboss.resteasy.reactive.server.core.CurrentRequestManager;
import org.jboss.resteasy.reactive.server.core.ResteasyReactiveRequestContext;
import org.jboss.resteasy.reactive.server.core.multipart.FormData;
import org.jboss.resteasy.reactive.server.multipart.FormValue;

import stirling.software.common.util.propertyeditor.JsonListPropertyEditor;
import stirling.software.common.util.propertyeditor.JsonObjectPropertyEditor;
import stirling.software.common.util.propertyeditor.StringToMapPropertyEditor;

import tools.jackson.core.type.TypeReference;

/**
 * Spring's {@code @InitBinder} editors for the current form: JSON values and {@code name[key]}
 * maps.
 */
public final class FormFields {

    private FormFields() {}

    /** First text value of a form field, or {@code null} when absent or a file. */
    public static String value(String name) {
        FormData form = form();
        FormValue field = form == null ? null : form.getFirst(name);
        return field == null || field.isFileItem() ? null : field.getValue();
    }

    /** Whether the current form sent {@code name} at all (Quarkus binds absent lists as empty). */
    public static boolean present(String name) {
        FormData form = form();
        return form != null && form.getFirst(name) != null;
    }

    /**
     * Spring's JsonListPropertyEditor; an absent field gives {@code null}, a blank one an empty
     * list.
     */
    public static <T> List<T> jsonList(String name, TypeReference<? extends List<T>> type) {
        String text = value(name);
        if (text == null) {
            return null;
        }
        JsonListPropertyEditor<T> editor = new JsonListPropertyEditor<>(type);
        editor.setAsText(text);
        @SuppressWarnings("unchecked")
        List<T> list = (List<T>) editor.getValue();
        return list;
    }

    /** Spring's JsonObjectPropertyEditor; {@code null} when the field is absent. */
    public static <T> T jsonObject(String name, Class<T> type) {
        String text = value(name);
        if (text == null) {
            return null;
        }
        JsonObjectPropertyEditor<T> editor = new JsonObjectPropertyEditor<>(type);
        editor.setAsText(text);
        return type.cast(editor.getValue());
    }

    /** A {@code Map<String,String>} bound from a JSON value and from {@code name[key]} fields. */
    public static Map<String, String> map(String name) {
        Map<String, String> result = null;
        String json = value(name);
        if (json != null) {
            StringToMapPropertyEditor editor = new StringToMapPropertyEditor();
            editor.setAsText(json);
            @SuppressWarnings("unchecked")
            Map<String, String> parsed = (Map<String, String>) editor.getValue();
            result = new LinkedHashMap<>(parsed);
        }
        FormData form = form();
        if (form == null) {
            return result;
        }
        String prefix = name + "[";
        for (String field : form) {
            if (!field.startsWith(prefix) || !field.endsWith("]")) {
                continue;
            }
            Deque<FormValue> values = form.get(field);
            FormValue first = values == null ? null : values.peekFirst();
            if (first == null || first.isFileItem()) {
                continue;
            }
            if (result == null) {
                result = new LinkedHashMap<>();
            }
            result.put(field.substring(prefix.length(), field.length() - 1), first.getValue());
        }
        return result;
    }

    private static final ThreadLocal<FormData> HANDED_OFF = new ThreadLocal<>();

    /** The current request's form, captured on the request thread for a job worker. */
    public static FormData capture() {
        FormData handed = HANDED_OFF.get();
        return handed != null ? handed : requestForm();
    }

    /** Runs {@code body} with {@code form} visible to {@link FormFields} on this thread. */
    public static <T> T withForm(FormData form, java.util.function.Supplier<T> body) {
        FormData previous = HANDED_OFF.get();
        HANDED_OFF.set(form);
        try {
            return body.get();
        } finally {
            if (previous == null) {
                HANDED_OFF.remove();
            } else {
                HANDED_OFF.set(previous);
            }
        }
    }

    private static FormData form() {
        FormData request = requestForm();
        return request != null ? request : HANDED_OFF.get();
    }

    private static FormData requestForm() {
        try {
            ResteasyReactiveRequestContext context = CurrentRequestManager.get();
            return context == null ? null : context.getFormData();
        } catch (RuntimeException e) {
            return null;
        }
    }
}
