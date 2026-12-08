package stirling.software.common.config.swagger;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.Parameter;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.eclipse.microprofile.openapi.OASFactory;
import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.models.Components;
import org.eclipse.microprofile.openapi.models.OpenAPI;
import org.eclipse.microprofile.openapi.models.Operation;
import org.eclipse.microprofile.openapi.models.media.MediaType;
import org.eclipse.microprofile.openapi.models.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import com.fasterxml.jackson.annotation.JsonIgnore;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.FormParam;

/**
 * Springdoc parity for {@code @BeanParam} multipart bodies: a named component per request class
 * with every bean field, where SmallRye inlines only the {@code @RestForm} ones.
 */
final class FormBodySchemas {

    private static final String MULTIPART = "multipart/form-data";
    private static final String REF_PREFIX = "#/components/schemas/";

    private final OpenAPI openAPI;
    private final Map<String, Schema> built = new LinkedHashMap<>();

    private FormBodySchemas(OpenAPI openAPI) {
        this.openAPI = openAPI;
    }

    /**
     * Replaces each inline multipart body backed by a {@code @BeanParam} with a named component.
     */
    static void apply(OpenAPI openAPI, Map<String, Method> methods) {
        if (openAPI.getPaths() == null) {
            return;
        }
        List<Map.Entry<Operation, Method>> ops = new ArrayList<>();
        Map<Class<?>, Integer> uses = new HashMap<>();
        openAPI.getPaths()
                .getPathItems()
                .forEach(
                        (path, item) ->
                                item.getOperations()
                                        .forEach(
                                                (verb, op) -> {
                                                    Method m =
                                                            methods.get(verb.name() + " " + path);
                                                    Parameter bean =
                                                            m == null ? null : beanParam(m);
                                                    if (bean != null) {
                                                        ops.add(Map.entry(op, m));
                                                        uses.merge(bean.getType(), 1, Integer::sum);
                                                    }
                                                }));
        FormBodySchemas schemas = new FormBodySchemas(openAPI);
        for (Map.Entry<Operation, Method> e : ops) {
            Method m = e.getValue();
            schemas.hoist(e.getKey(), m, uses.get(beanParam(m).getType()) == 1);
        }
    }

    private void hoist(Operation op, Method method, boolean soleUser) {
        if (op.getRequestBody() == null || op.getRequestBody().getContent() == null) {
            return;
        }
        MediaType media = op.getRequestBody().getContent().getMediaType(MULTIPART);
        if (media == null || media.getSchema() == null || media.getSchema().getRef() != null) {
            return;
        }
        Schema inline = media.getSchema();
        Map<String, Schema> props =
                inline.getProperties() == null
                        ? new LinkedHashMap<>()
                        : new LinkedHashMap<>(inline.getProperties());
        List<String> files = new ArrayList<>();
        List<String> scalars = new ArrayList<>();
        for (Parameter p : method.getParameters()) {
            String form = formName(p);
            if (form != null) {
                (isUpload(p.getType()) ? files : scalars).add(form);
            }
        }
        if (!scalars.isEmpty() && !soleUser) {
            return;
        }
        Parameter bean = beanParam(method);
        Class<?> type = bean.getType();
        String name = type.getSimpleName();
        files.forEach(props::remove);
        if (!built.containsKey(name)) {
            built.put(name, null);
            Schema component = beanSchema(type, props);
            built.put(name, component);
            components().addSchema(name, component);
        }
        Schema ref = OASFactory.createSchema().ref(REF_PREFIX + name);
        if (files.isEmpty()) {
            media.setSchema(ref);
            return;
        }
        // Springdoc's shape for a bean beside file parts: the parts plus the bean as one property
        Map<String, Schema> body = new LinkedHashMap<>();
        for (String file : files) {
            Schema part = inline.getProperties() == null ? null : inline.getProperties().get(file);
            if (part != null) {
                body.put(file, isBinary(part) ? binary() : part);
            }
        }
        body.put(bean.isNamePresent() ? bean.getName() : "request", ref);
        inline.setProperties(body);
        if (inline.getRequired() != null) {
            inline.setRequired(inline.getRequired().stream().filter(files::contains).toList());
        }
    }

    /** The method's single {@code @BeanParam}, or null. */
    private static Parameter beanParam(Method method) {
        Parameter bean = null;
        for (Parameter p : method.getParameters()) {
            if (p.isAnnotationPresent(BeanParam.class)) {
                if (bean != null) {
                    return null;
                }
                bean = p;
            }
        }
        return bean;
    }

    private static String formName(Parameter p) {
        RestForm rest = p.getAnnotation(RestForm.class);
        if (rest != null) {
            return rest.value().isEmpty() ? p.getName() : rest.value();
        }
        FormParam form = p.getAnnotation(FormParam.class);
        return form == null ? null : form.value();
    }

    private Components components() {
        if (openAPI.getComponents() == null) {
            openAPI.setComponents(OASFactory.createComponents());
        }
        return openAPI.getComponents();
    }

    /** A bean's properties: SmallRye's form schema where it has one, reflection otherwise. */
    private Schema beanSchema(Class<?> type, Map<String, Schema> smallrye) {
        Schema schema = OASFactory.createSchema().addType(Schema.SchemaType.OBJECT);
        List<String> required = new ArrayList<>();
        for (Property prop : properties(type)) {
            Schema existing = smallrye == null ? null : smallrye.get(prop.name);
            Schema s =
                    existing == null || prop.fromGetter()
                            ? propertySchema(prop)
                            : patch(existing, prop);
            if (s == null) {
                continue;
            }
            schema.addProperty(prop.name, s);
            if (prop.required()) {
                required.add(prop.name);
            }
        }
        if (smallrye != null) {
            smallrye.forEach(
                    (name, s) -> {
                        if (schema.getProperties() == null
                                || !schema.getProperties().containsKey(name)) {
                            schema.addProperty(name, s);
                        }
                    });
        }
        if (!required.isEmpty()) {
            schema.setRequired(required);
        }
        return schema;
    }

    /** Springdoc's rendering of a SmallRye form property. */
    private Schema patch(Schema s, Property prop) {
        if (isBinary(s)) {
            return binary();
        }
        Schema enumRef = enumRef(s);
        if (enumRef != null) {
            s.setAllOf(null);
            s.setRef(null);
            s.setType(List.of(Schema.SchemaType.STRING));
            s.setEnumeration(enumValues(prop, enumRef.getEnumeration()));
        }
        var ann = prop.ann;
        if (ann != null && ann.type() != SchemaType.DEFAULT && !isArray(s)) {
            s.setType(List.of(Schema.SchemaType.valueOf(ann.type().name())));
            if (ann.format().isEmpty()) {
                s.setFormat(null);
            }
        }
        if (ann != null && !ann.example().isEmpty() && isString(s)) {
            s.setExample(ann.example());
        }
        return s;
    }

    private static boolean isBinary(Schema s) {
        return isString(s) && "binary".equals(s.getFormat());
    }

    private static boolean isString(Schema s) {
        return s.getType() != null && s.getType().contains(Schema.SchemaType.STRING);
    }

    private static boolean isArray(Schema s) {
        return s.getType() != null && s.getType().contains(Schema.SchemaType.ARRAY);
    }

    private static Schema binary() {
        return OASFactory.createSchema().addType(Schema.SchemaType.STRING).format("binary");
    }

    /** The enum component a property points at, directly or via a single allOf. */
    private Schema enumRef(Schema s) {
        String ref = s.getRef();
        if (ref == null && s.getAllOf() != null && s.getAllOf().size() == 1) {
            ref = s.getAllOf().get(0).getRef();
        }
        if (ref == null || !ref.startsWith(REF_PREFIX) || openAPI.getComponents() == null) {
            return null;
        }
        Map<String, Schema> all = openAPI.getComponents().getSchemas();
        Schema target = all == null ? null : all.get(ref.substring(REF_PREFIX.length()));
        return target != null && target.getEnumeration() != null ? target : null;
    }

    // Springdoc lists the annotation's values and then the Java constants, duplicates included
    private static List<Object> enumValues(Property prop, List<Object> constants) {
        List<Object> values = new ArrayList<>();
        if (prop.ann != null) {
            values.addAll(Arrays.asList(prop.ann.enumeration()));
        }
        values.addAll(constants);
        return values;
    }

    /** A property built from its Java type and annotation, for fields SmallRye did not see. */
    private Schema propertySchema(Property prop) {
        var ann = prop.ann;
        Schema s = typeSchema(prop.type, prop);
        if (s == null) {
            return null;
        }
        // Springdoc publishes a single upload as a bare binary string
        if (s.getRef() != null || isBinary(s)) {
            return s;
        }
        if (ann == null) {
            return s;
        }
        if (!ann.description().isEmpty()) {
            s.setDescription(ann.description());
            if (s.getAdditionalPropertiesSchema() != null) {
                s.getAdditionalPropertiesSchema().setDescription(ann.description());
            }
        }
        if (ann.type() != SchemaType.DEFAULT && !isArray(s)) {
            s.setType(List.of(Schema.SchemaType.valueOf(ann.type().name())));
            s.setFormat(null);
        }
        if (!ann.format().isEmpty()) {
            s.setFormat(ann.format());
        }
        if (ann.enumeration().length > 0) {
            List<Object> values = new ArrayList<>();
            for (String v : ann.enumeration()) {
                values.add(parse(v, s));
            }
            if (s.getEnumeration() != null) {
                values.addAll(s.getEnumeration());
            }
            s.setEnumeration(values);
        }
        if (!ann.defaultValue().isEmpty()) {
            s.setDefaultValue(parse(ann.defaultValue(), s));
        }
        if (!ann.example().isEmpty()) {
            s.setExample(parse(ann.example(), s));
        }
        if (!ann.minimum().isEmpty()) {
            s.setMinimum(new BigDecimal(ann.minimum()));
        }
        if (!ann.maximum().isEmpty()) {
            s.setMaximum(new BigDecimal(ann.maximum()));
        }
        if (ann.minLength() > 0) {
            s.setMinLength(ann.minLength());
        }
        return s;
    }

    private Schema typeSchema(Type type, Property prop) {
        Class<?> raw = rawClass(type);
        if (raw == null) {
            return null;
        }
        if (raw == String.class || raw == char.class || raw == Character.class) {
            return string();
        }
        if (raw == boolean.class || raw == Boolean.class) {
            return OASFactory.createSchema().addType(Schema.SchemaType.BOOLEAN);
        }
        if (raw == int.class || raw == Integer.class || raw == short.class || raw == Short.class) {
            return number(Schema.SchemaType.INTEGER, "int32");
        }
        if (raw == long.class || raw == Long.class) {
            return number(Schema.SchemaType.INTEGER, "int64");
        }
        if (raw == float.class || raw == Float.class) {
            return number(Schema.SchemaType.NUMBER, "float");
        }
        if (raw == double.class || raw == Double.class) {
            return number(Schema.SchemaType.NUMBER, "double");
        }
        if (raw == BigDecimal.class) {
            return OASFactory.createSchema().addType(Schema.SchemaType.NUMBER);
        }
        if (raw.isEnum()) {
            List<Object> values = new ArrayList<>();
            for (Object c : raw.getEnumConstants()) {
                values.add(((Enum<?>) c).name());
            }
            return string().enumeration(values);
        }
        if (isUpload(raw)) {
            return binary();
        }
        if (Collection.class.isAssignableFrom(raw) || raw.isArray()) {
            Type item = raw.isArray() ? raw.getComponentType() : typeArg(type, 0);
            Schema items = item == null ? null : typeSchema(item, prop);
            if (items == null) {
                return null;
            }
            return OASFactory.createSchema().addType(Schema.SchemaType.ARRAY).items(items);
        }
        if (Map.class.isAssignableFrom(raw)) {
            Type value = typeArg(type, 1);
            Schema values = value == null ? null : typeSchema(value, prop);
            return OASFactory.createSchema()
                    .addType(Schema.SchemaType.OBJECT)
                    .additionalPropertiesSchema(values);
        }
        if (raw.getName().startsWith("java.")) {
            return null;
        }
        return OASFactory.createSchema().ref(REF_PREFIX + pojo(raw, prop));
    }

    /** Registers a nested type as a component; springdoc describes it with its first referrer. */
    private String pojo(Class<?> raw, Property referrer) {
        String name = raw.getSimpleName();
        // SmallRye's own schema for a JSON-bound type is richer (validation constraints)
        Map<String, Schema> existing = components().getSchemas();
        if (built.containsKey(name) || (existing != null && existing.containsKey(name))) {
            return name;
        }
        built.put(name, null);
        Schema schema = beanSchema(raw, null);
        if (referrer.ann != null && !referrer.ann.description().isEmpty()) {
            schema.setDescription(referrer.ann.description());
        }
        built.put(name, schema);
        components().addSchema(name, schema);
        return name;
    }

    private static boolean isUpload(Class<?> raw) {
        String n = raw.getName();
        return n.endsWith(".FileUpload") || n.endsWith(".MultipartFile");
    }

    private static Schema string() {
        return OASFactory.createSchema().addType(Schema.SchemaType.STRING);
    }

    private static Schema number(Schema.SchemaType type, String format) {
        return OASFactory.createSchema().addType(type).format(format);
    }

    private static Object parse(String value, Schema s) {
        if (s.getType() == null) {
            return value;
        }
        try {
            if (s.getType().contains(Schema.SchemaType.INTEGER)) {
                return Long.valueOf(value).intValue() == Long.parseLong(value)
                        ? (Object) Integer.valueOf(value)
                        : Long.valueOf(value);
            }
            if (s.getType().contains(Schema.SchemaType.NUMBER)) {
                return new BigDecimal(value);
            }
            if (s.getType().contains(Schema.SchemaType.BOOLEAN)) {
                return Boolean.valueOf(value);
            }
        } catch (NumberFormatException e) {
            return value;
        }
        return value;
    }

    private static Class<?> rawClass(Type type) {
        if (type instanceof Class<?> c) {
            return c;
        }
        if (type instanceof ParameterizedType p && p.getRawType() instanceof Class<?> c) {
            return c;
        }
        if (type instanceof java.lang.reflect.WildcardType w && w.getUpperBounds().length == 1) {
            return rawClass(w.getUpperBounds()[0]);
        }
        return null;
    }

    private static Type typeArg(Type type, int index) {
        if (type instanceof ParameterizedType p && p.getActualTypeArguments().length > index) {
            return p.getActualTypeArguments()[index];
        }
        return null;
    }

    /** A bean property: its field, and the getter's annotation when the getter carries one. */
    private record Property(
            String name,
            Type type,
            org.eclipse.microprofile.openapi.annotations.media.Schema ann,
            boolean fromGetter,
            boolean notNull) {

        boolean required() {
            return notNull || (ann != null && ann.required());
        }
    }

    /** Instance fields, superclass first, each overridden by the most specific getter. */
    private static List<Property> properties(Class<?> type) {
        List<Class<?>> chain = new ArrayList<>();
        for (Class<?> c = type; c != null && c != Object.class; c = c.getSuperclass()) {
            chain.add(0, c);
        }
        Map<String, Property> props = new LinkedHashMap<>();
        Set<String> skipped = new HashSet<>();
        for (Class<?> c : chain) {
            for (Field f : c.getDeclaredFields()) {
                if (Modifier.isStatic(f.getModifiers()) || f.isSynthetic()) {
                    continue;
                }
                var ann =
                        f.getAnnotation(
                                org.eclipse.microprofile.openapi.annotations.media.Schema.class);
                if (Modifier.isTransient(f.getModifiers())
                        || f.isAnnotationPresent(JsonIgnore.class)
                        || (ann != null && ann.hidden())) {
                    props.remove(f.getName());
                    skipped.add(f.getName());
                    continue;
                }
                props.put(
                        f.getName(),
                        new Property(f.getName(), f.getGenericType(), ann, false, notNull(f)));
            }
        }
        for (Map.Entry<String, Property> e : props.entrySet()) {
            var getter = getterAnnotation(type, e.getKey());
            if (getter != null) {
                Property p = e.getValue();
                e.setValue(new Property(p.name(), p.type(), getter, true, p.notNull()));
            }
        }
        addGetterOnly(type, props, skipped);
        props.values().removeIf(p -> p.ann != null && p.ann.hidden());
        return new ArrayList<>(props.values());
    }

    // Springdoc saw Jackson properties, so computed getters such as getRotationValue() count too
    private static void addGetterOnly(
            Class<?> type, Map<String, Property> props, Set<String> skipped) {
        for (Method m : type.getMethods()) {
            String name = getterProperty(m);
            if (name == null
                    || m.isAnnotationPresent(JsonIgnore.class)
                    || props.keySet().stream().anyMatch(name::equalsIgnoreCase)
                    || skipped.stream().anyMatch(name::equalsIgnoreCase)) {
                continue;
            }
            var ann =
                    m.getAnnotation(
                            org.eclipse.microprofile.openapi.annotations.media.Schema.class);
            if (ann == null || !ann.hidden()) {
                props.put(
                        name, new Property(name, m.getGenericReturnType(), ann, true, notNull(m)));
            }
        }
    }

    /** Jackson's property name for a no-arg getter, or null. */
    private static String getterProperty(Method m) {
        if (m.getParameterCount() != 0
                || Modifier.isStatic(m.getModifiers())
                || m.getDeclaringClass() == Object.class
                || m.getReturnType() == void.class) {
            return null;
        }
        String n = m.getName();
        String bare;
        if (n.startsWith("get") && n.length() > 3) {
            bare = n.substring(3);
        } else if (n.startsWith("is") && n.length() > 2 && m.getReturnType() == boolean.class) {
            bare = n.substring(2);
        } else {
            return null;
        }
        int upper = 0;
        while (upper < bare.length() && Character.isUpperCase(bare.charAt(upper))) {
            upper++;
        }
        return bare.substring(0, upper).toLowerCase(java.util.Locale.ROOT) + bare.substring(upper);
    }

    private static boolean notNull(java.lang.reflect.AnnotatedElement e) {
        return e.isAnnotationPresent(jakarta.validation.constraints.NotNull.class)
                || e.isAnnotationPresent(jakarta.validation.constraints.NotBlank.class)
                || e.isAnnotationPresent(jakarta.validation.constraints.NotEmpty.class);
    }

    private static org.eclipse.microprofile.openapi.annotations.media.Schema getterAnnotation(
            Class<?> type, String field) {
        String suffix = Character.toUpperCase(field.charAt(0)) + field.substring(1);
        for (String prefix : List.of("get", "is")) {
            try {
                Method m = type.getMethod(prefix + suffix);
                var ann =
                        m.getAnnotation(
                                org.eclipse.microprofile.openapi.annotations.media.Schema.class);
                if (ann != null) {
                    return ann;
                }
            } catch (NoSuchMethodException ignored) {
                // no such accessor
            }
        }
        return null;
    }
}
