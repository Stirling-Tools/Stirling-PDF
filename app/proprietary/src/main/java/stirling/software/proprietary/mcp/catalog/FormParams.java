package stirling.software.proprietary.mcp.catalog;

import java.lang.reflect.Parameter;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.util.Collection;

import org.jboss.resteasy.reactive.PartType;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.RestQuery;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.FormParam;
import jakarta.ws.rs.QueryParam;

import stirling.software.common.web.MultipartFile;

/** Reads a handler's form and query parameters, as Spring's @RequestParam/@RequestPart were. */
public final class FormParams {

    private FormParams() {}

    /** The wire name, or null when the parameter is not a form or query parameter. */
    public static String name(Parameter p) {
        String name = null;
        if (p.getAnnotation(RestForm.class) instanceof RestForm form) {
            name = form.value();
        } else if (p.getAnnotation(RestQuery.class) instanceof RestQuery query) {
            name = query.value();
        } else if (p.getAnnotation(FormParam.class) instanceof FormParam form) {
            name = form.value();
        } else if (p.getAnnotation(QueryParam.class) instanceof QueryParam query) {
            name = query.value();
        } else {
            return null;
        }
        if (!name.isEmpty()) {
            return name;
        }
        return p.isNamePresent() ? p.getName() : null;
    }

    /** The {@code @DefaultValue}, or null. */
    public static String defaultValue(Parameter p) {
        DefaultValue value = p.getAnnotation(DefaultValue.class);
        return value == null ? null : value.value();
    }

    /** A typed part (main's @RequestPart); only String and byte[] ones are carried as text. */
    public static boolean isPart(Parameter p) {
        return p.isAnnotationPresent(PartType.class) || p.getType() == byte[].class;
    }

    public static boolean isTextPart(Parameter p) {
        return isPart(p) && (p.getType() == byte[].class || p.getType() == String.class);
    }

    // Spring's required flag is not carried over, so only explicit validation marks a param
    // required.
    public static boolean isRequired(Parameter p) {
        return p.isAnnotationPresent(jakarta.validation.constraints.NotNull.class)
                || p.isAnnotationPresent(jakarta.validation.constraints.NotBlank.class)
                || p.isAnnotationPresent(jakarta.validation.constraints.NotEmpty.class);
    }

    public static boolean isFileClass(Class<?> c) {
        return MultipartFile.class.isAssignableFrom(c) || FileUpload.class.isAssignableFrom(c);
    }

    /** A file, an array of files or a collection of files. */
    public static boolean isFile(Type type) {
        if (type instanceof Class<?> c) {
            return isFileClass(c) || (c.isArray() && isFileClass(c.getComponentType()));
        }
        if (type instanceof ParameterizedType pt
                && pt.getRawType() instanceof Class<?> raw
                && Collection.class.isAssignableFrom(raw)) {
            Type[] args = pt.getActualTypeArguments();
            return args.length == 1 && args[0] instanceof Class<?> item && isFileClass(item);
        }
        return false;
    }
}
